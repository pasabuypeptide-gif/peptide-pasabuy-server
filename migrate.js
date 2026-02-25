const fs = require('fs');
const { parse } = require('csv-parse/sync');
const db = require('./src/config/database');

async function migrate() {
  // Read orders.csv
  const ordersFile = fs.readFileSync('orders.csv');
  const orders = parse(ordersFile, { columns: true, skip_empty_lines: true });
  
  for (const order of orders) {
    try {
      await db.query(
        `INSERT INTO orders (id, customer_name, phone, address, items, subtotal, total_amount, remaining)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO NOTHING`,
        [
          order['Order ID'],
          order['Customer Name'],
          order['Phone'],
          order['Address'],
          order['Items JSON'],
          order['Subtotal'],
          order['Total Amount'],
          order['Total Amount']
        ]
      );
    } catch (e) {
      console.log('Skipped order:', order['Order ID']);
    }
  }
  
  console.log('Migration complete!');
  process.exit(0);
}

migrate();
