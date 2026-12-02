
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const pool = require('./db');
const authMiddleware = require('./middleware/auth');
const { validateProduct, validateId } = require('./services/productValidation');

const app = express();



app.use(cors({
  origin: true,
  credentials: true
}));
app.options('*', cors());
app.use(express.json());



// Перевірка сервера
app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      database: 'disconnected'
    });
  }
});

// Public catalog
app.get('/products', async (req, res) => {
  try {
    const result = await pool.query(`SELECT p.id, p.name, p.price, p.stock, c.name AS category
      FROM products p JOIN categories c ON c.id=p.category_id ORDER BY p.id`);
    res.json(result.rows);
  } catch (error) { res.status(500).json({ error: 'Database query failed' }); }
});

// DropshipHub business module: products owned by the signed-in user.
app.get('/api/v1/products', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(`SELECT p.id,p.name,p.description,p.price,p.stock,p.category_id,c.name AS category
      FROM products p JOIN categories c ON c.id=p.category_id
      WHERE p.owner_id=$1 ORDER BY p.id DESC`, [req.user.id]);
    res.json({ products: result.rows });
  } catch (error) { res.status(500).json({ error: 'Could not load products' }); }
});

app.get('/api/v1/categories', authMiddleware, async (req, res) => {
  try { const result = await pool.query('SELECT id,name FROM categories ORDER BY name'); res.json({ categories: result.rows }); }
  catch (error) { res.status(500).json({ error: 'Could not load categories' }); }
});

app.post('/api/v1/products', authMiddleware, async (req, res) => {
  const result = validateProduct(req.body);
  if (!result.ok) return res.status(400).json({ error: result.error });
  try {
    const category = await pool.query('SELECT id FROM categories WHERE id=$1', [result.value.category_id]);
    if (!category.rows.length) return res.status(400).json({ error: 'Category does not exist' });
    const saved = await pool.query(`INSERT INTO products(owner_id,category_id,name,description,price,stock)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING id,name,description,price,stock,category_id`,
      [req.user.id,result.value.category_id,result.value.name,result.value.description,result.value.price,result.value.stock]);
    res.status(201).json({ product: saved.rows[0] });
  } catch (error) { res.status(500).json({ error: 'Could not create product' }); }
});

app.put('/api/v1/products/:id', authMiddleware, async (req, res) => {
  const id = validateId(req.params.id);
  const validated = validateProduct(req.body);
  if (!id || !validated.ok) return res.status(400).json({ error: validated.error || 'Invalid product id' });
  try {
    const category = await pool.query('SELECT id FROM categories WHERE id=$1', [validated.value.category_id]);
    if (!category.rows.length) return res.status(400).json({ error: 'Category does not exist' });
    const result = await pool.query(`UPDATE products SET name=$1,description=$2,price=$3,stock=$4,category_id=$5
      WHERE id=$6 AND owner_id=$7 RETURNING id,name,description,price,stock,category_id`,
      [validated.value.name,validated.value.description,validated.value.price,validated.value.stock,
       validated.value.category_id,id,req.user.id]);
    if (!result.rows.length) return res.status(404).json({ error: 'Product not found' });
    res.json({ product: result.rows[0] });
  } catch (error) { res.status(500).json({ error: 'Could not update product' }); }
});

app.delete('/api/v1/products/:id', authMiddleware, async (req, res) => {
  const id = validateId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid product id' });
  try {
    const result = await pool.query('DELETE FROM products WHERE id=$1 AND owner_id=$2 RETURNING id', [id,req.user.id]);
    if (!result.rows.length) return res.status(404).json({ error: 'Product not found' });
    res.json({ message: 'Product deleted' });
  } catch (error) {
    if (error.code === '23503') return res.status(409).json({ error: 'Product is used in an order' });
    res.status(500).json({ error: 'Could not delete product' });
  }
});

// Реєстрація
app.post('/api/v1/auth/register', async (req, res) => {
  try {
    const { full_name, email, password } = req.body || {};
    if (typeof full_name !== 'string' || typeof email !== 'string' || typeof password !== 'string') return res.status(400).json({error:'Invalid registration fields'});

    if (!full_name || !email || !password || password.length < 8) {
      return res.status(400).json({
        error: 'Name, email and password (at least 8 characters) are required'
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const result = await pool.query(
      `INSERT INTO users (full_name, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, full_name, email, created_at`,
      [full_name.trim(), email.trim().toLowerCase(), passwordHash]
    );

    res.status(201).json({
      message: 'Registration successful',
      user: result.rows[0]
    });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ error: 'Email already registered' });
    }
    console.error('Registration error:', error.message);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// Вхід
app.post('/api/v1/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string') return res.status(400).json({error:'Invalid login fields'});

    if (!email || !password) {
      return res.status(400).json({
        error: 'Email and password are required'
      });
    }

    const result = await pool.query(
      `SELECT id, full_name, email, password_hash
       FROM users WHERE email = $1`,
      [email.trim().toLowerCase()]
    );

    const user = result.rows[0];

    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const token = jwt.sign(
      { id: user.id, email: user.email },
      process.env.JWT_SECRET,
      { expiresIn: '2h' }
    );

    res.json({
      message: 'Login successful',
      token,
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email
      }
    });
  } catch (error) {
    console.error('Login error:', error.message);
    res.status(500).json({ error: 'Login failed' });
  }
});

// Захищений профіль користувача
app.get('/api/v1/users/me', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, full_name, email, created_at
       FROM users WHERE id = $1`,
      [req.user.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({ user: result.rows[0] });
  } catch (error) {
    console.error('Profile error:', error.message);
    res.status(500).json({ error: 'Could not load user profile' });
  }
});

const frontendDir = path.join(__dirname, 'frontend');

app.get('/login', (req, res) => {
  res.sendFile(path.join(frontendDir, 'index.html'));
});

app.get('/register', (req, res) => {
  res.sendFile(path.join(frontendDir, 'index.html'));
});

app.get('/dashboard', (req, res) => {
  res.sendFile(path.join(frontendDir, 'dashboard.html'));
});

app.use(express.static(frontendDir));

const port = Number(process.env.PORT || 3000);
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('JWT_SECRET must contain at least 32 characters'); process.exit(1);
}

pool.query('SELECT 1')
  .then(() => {
    console.log('Database connected successfully');
    app.listen(port, () => {
      console.log(`Server listening on port ${port}`);
    });
  })
  .catch(error => {
    console.error('Database connection failed:', error.message);
    process.exit(1);
  });
