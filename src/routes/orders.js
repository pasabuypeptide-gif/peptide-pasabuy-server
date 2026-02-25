const express = require('express');
const router = express.Router();
const orderController = require('../controllers/orderController');

router.post('/', orderController.createOrder);
router.get('/products', orderController.getProducts);
router.get('/', orderController.getAllOrders);
router.get('/status', async (req, res) => {
  const db = require('../config/database');
  const result = await db.query("SELECT value FROM settings WHERE key = 'orders_enabled'");
  res.json({ enabled: result.rows[0]?.value === 'true' });
});
router.get('/:id', orderController.getOrderById);
router.put('/:id', orderController.updateOrder);
router.delete('/:id', orderController.deleteOrder);
router.post('/payment', orderController.recordPayment);
router.post('/toggle-status', orderController.toggleOrderStatus);

module.exports = router;