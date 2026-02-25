const { v4: uuidv4 } = require('uuid');
const db = require('../config/database');

// This replaces your submitNewOrder function
exports.createOrder = async (req, res) => {
  try {
    const { customerName, facebookName, phone, email, address, items, subtotal, notes } = req.body;
    
    // Check if orders are enabled
    const settings = await db.query("SELECT value FROM settings WHERE key = 'orders_enabled'");
    if (settings.rows[0]?.value !== 'true') {
      return res.status(403).json({ success: false, error: 'Orders are currently disabled' });
    }
    
    // Create order ID like ORD1234567890
    const orderId = 'ORD' + Date.now();
    
    // Calculate if has boxes (for pasabuy fee)
    const hasBoxes = items.some(item => item.type === 'box');
    const pasabuyFee = hasBoxes ? 600 : 0;
    const totalAmount = subtotal + pasabuyFee;
    
    // Simple batch calculation (fills batches of 10)
    const batchInfo = [];
    const vialItems = items.filter(item => item.type === 'vial');
    
    vialItems.forEach(item => {
      const qty = parseInt(item.qty) || 0;
      const batches = Math.ceil(qty / 10);
      const itemBatches = [];
      
      for (let i = 1; i <= batches; i++) {
        const remaining = qty - ((i-1) * 10);
        const thisBatchQty = Math.min(remaining, 10);
        itemBatches.push({
          batchId: `${item.productId || item.id}_B${i}`,
          batchNum: i,
          qty: thisBatchQty
        });
      }
      
      batchInfo.push({
        productId: item.productId || item.id,
        productName: item.name || item.product,
        totalQty: qty,
        batches: itemBatches
      });
    });
    
    // Save to database
    await db.query(
      `INSERT INTO orders (
        id, customer_name, facebook_name, phone, email, address,
        items, subtotal, pasabuy_fee, total_amount, remaining, batch_info, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        orderId, customerName, facebookName, phone, email, address,
        JSON.stringify(items), subtotal, pasabuyFee, totalAmount, totalAmount, 
        JSON.stringify(batchInfo), notes || ''
      ]
    );
    
    // Send email if provided
    if (email) {
      const nodemailer = require('nodemailer');
      const transporter = nodemailer.createTransport({
        service: process.env.EMAIL_SERVICE,
        auth: {
          user: process.env.EMAIL_USER,
          pass: process.env.EMAIL_PASS
        }
      });
      
      const itemsList = items.map(item => 
        `• ${item.name || item.product} x${item.qty} - ₱${(item.price * item.qty).toLocaleString()}`
      ).join('\n');
      
      await transporter.sendMail({
        from: '"Peptide Pasabuy" <' + process.env.EMAIL_USER + '>',
        to: email,
        subject: `Order Confirmation #${orderId}`,
        text: `Dear ${customerName},

Thank you for your order!

Order ID: ${orderId}
Items:
${itemsList}

Subtotal: ₱${subtotal.toLocaleString()}
${pasabuyFee > 0 ? 'Pasabuy Fee: ₱' + pasabuyFee.toLocaleString() + '\n' : ''}
Total: ₱${totalAmount.toLocaleString()}

Please pay within 24 hours.

Best regards,
Alexis`
      });
    }
    
    // Log the action
    await db.query(
      'INSERT INTO logs (action, user_name, details) VALUES ($1, $2, $3)',
      ['NEW_ORDER', 'CUSTOMER', `Order ${orderId} created`]
    );
    
    res.json({ 
      success: true, 
      orderId,
      batchInfo,
      totalAmount,
      pasabuyFee
    });
    
  } catch (error) {
    console.error('Create order error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
};

// Get all orders (for admin)
exports.getAllOrders = async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM orders ORDER BY timestamp DESC');
    
    const orders = result.rows.map(row => ({
      ...row,
      items: row.items || [],
      batchInfo: row.batch_info || []
    }));
    
    res.json({ success: true, data: orders });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// Get single order by ID
exports.getOrderById = async (req, res) => {
  try {
    const { id } = req.params;
    const result = await db.query('SELECT * FROM orders WHERE id = $1', [id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Order not found' });
    }
    
    const order = result.rows[0];
    order.items = order.items || [];
    order.batchInfo = order.batch_info || [];
    
    res.json({ success: true, data: order });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// Update order (admin)
exports.updateOrder = async (req, res) => {
  try {
    const { id } = req.params;
    const updates = req.body;
    
    // Build dynamic update query
    const fields = [];
    const values = [];
    let paramCount = 1;
    
    if (updates.customerName) {
      fields.push(`customer_name = $${paramCount++}`);
      values.push(updates.customerName);
    }
    if (updates.paymentStatus) {
      fields.push(`payment_status = $${paramCount++}`);
      values.push(updates.paymentStatus);
    }
    if (updates.downpayment !== undefined) {
      fields.push(`downpayment = $${paramCount++}`);
      values.push(updates.downpayment);
    }
    if (updates.remaining !== undefined) {
      fields.push(`remaining = $${paramCount++}`);
      values.push(updates.remaining);
    }
    if (updates.notes !== undefined) {
      fields.push(`notes = $${paramCount++}`);
      values.push(updates.notes);
    }
    
    fields.push(`last_updated = $${paramCount++}`);
    values.push(new Date());
    values.push(id); // for WHERE clause
    
    const query = `UPDATE orders SET ${fields.join(', ')} WHERE id = $${paramCount}`;
    await db.query(query, values);
    
    await db.query(
      'INSERT INTO logs (action, user_name, details) VALUES ($1, $2, $3)',
      ['UPDATE_ORDER', 'ADMIN', `Order ${id} updated`]
    );
    
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// Record payment
exports.recordPayment = async (req, res) => {
  try {
    const { orderId, amount, method, notes } = req.body;
    
    // Get current order
    const orderResult = await db.query('SELECT * FROM orders WHERE id = $1', [orderId]);
    if (orderResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Order not found' });
    }
    
    const order = orderResult.rows[0];
    const currentDownpayment = parseFloat(order.downpayment) || 0;
    const newDownpayment = currentDownpayment + parseFloat(amount);
    const totalAmount = parseFloat(order.total_amount);
    let remaining = totalAmount - newDownpayment;
    
    let status = 'PARTIAL';
    if (remaining <= 0.01) {
      status = 'PAID';
      remaining = 0;
    }
    
    // Update order
    await db.query(
      'UPDATE orders SET payment_status = $1, downpayment = $2, remaining = $3, last_updated = $4 WHERE id = $5',
      [status, newDownpayment, remaining, new Date(), orderId]
    );
    
    // Record payment
    const paymentId = 'PAY' + Math.random().toString(36).substr(2, 8).toUpperCase();
    await db.query(
      'INSERT INTO payments (id, order_id, amount, method, notes) VALUES ($1, $2, $3, $4, $5)',
      [paymentId, orderId, amount, method || 'MANUAL', notes || '']
    );
    
    // If fully paid, move to completed
    if (status === 'PAID') {
      await db.query(
        `INSERT INTO completed_orders (id, original_order_id, customer_name, items, total_amount, payment_method)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        ['COMP' + Date.now(), orderId, order.customer_name, order.items, totalAmount, method || 'MANUAL']
      );
    }
    
    res.json({
      success: true,
      paymentId,
      status,
      downpayment: newDownpayment,
      remaining
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// Delete order
exports.deleteOrder = async (req, res) => {
  try {
    const { id } = req.params;
    await db.query('DELETE FROM orders WHERE id = $1', [id]);
    
    await db.query(
      'INSERT INTO logs (action, user_name, details) VALUES ($1, $2, $3)',
      ['DELETE_ORDER', 'ADMIN', `Order ${id} deleted`]
    );
    
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// Get products
exports.getProducts = async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM products WHERE active = true');
    res.json({ success: true, data: result.rows });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// Toggle order status (enable/disable orders)
exports.toggleOrderStatus = async (req, res) => {
  try {
    const { enabled } = req.body;
    await db.query(
      `INSERT INTO settings (key, value) VALUES ('orders_enabled', $1)
       ON CONFLICT (key) DO UPDATE SET value = $1`,
      [enabled ? 'true' : 'false']
    );
    
    res.json({ success: true, enabled });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};