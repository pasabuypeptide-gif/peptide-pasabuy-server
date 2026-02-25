const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');

dotenv.config();

console.log('=== DEBUG ===');
console.log('DATABASE_URL exists:', !!process.env.DATABASE_URL);
console.log('=== END DEBUG ===');

const app = express();
app.use(cors());
app.use(express.json());

const orderRoutes = require('./routes/orders');

app.use('/api/orders', orderRoutes);

app.get('/', (req, res) => {
  res.json({ message: 'Peptide Pasabuy API is running!' });
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, '0.0.0.0', () => {
  console.log('🚀 Server running on port ' + PORT);
});