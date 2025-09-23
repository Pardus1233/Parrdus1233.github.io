const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const path = require('path');


const app = express();
const PORT = 3000;

app.use(express.json());
app.use(cors());

// --- 1. CONFIGURACIÓN DE ARCHIVOS ESTÁTICOS (FRONTEND) ---

// 🚨 LÍNEA CLAVE 1: Define la ruta ABSOLUTA de tu carpeta 'work'.
const FRONTEND_DIR = path.resolve('D:/work'); 

// Middleware para servir archivos estáticos desde la carpeta 'work'
app.use(express.static(FRONTEND_DIR));

// 🚨 LÍNEA CLAVE 2: Ruta principal para servir la página de inicio.
app.get('/', (req, res) => {
    res.sendFile(path.join(FRONTEND_DIR, 'indexprueba.html'));
});

// -----------------------------------------------------------


// Conexión a la base de datos (SQLite)
const db = new sqlite3.Database('./apuestas.db', (err) => {
    if (err) {
        return console.error(err.message);
    }
    console.log('Conectado a la base de datos SQLite.');
});

// Crear la tabla de usuarios y apuestas si no existen
db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    balance REAL DEFAULT 100
)`);

db.run(`CREATE TABLE IF NOT EXISTS bets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER,
    matchId INTEGER,
    amount REAL,
    odds REAL,
    team TEXT NOT NULL,
    FOREIGN KEY (userId) REFERENCES users(id)
)`);

// Middleware para verificar el token JWT
const auth = (req, res, next) => {
    const token = req.header('x-auth-token');
    if (!token) return res.status(401).json({ error: 'Acceso denegado. No hay token.' });

    try {
        const decoded = jwt.verify(token, 'CLAVE_SECRETA');
        req.user = decoded;
        next();
    } catch (error) {
        res.status(400).json({ error: 'Token inválido.' });
    }
};

// --- 2. RUTAS DE LA API ---

// Ruta de registro
app.post('/api/register', async (req, res) => {
    try {
        const { username, password } = req.body;
        if (!username || !password) {
            return res.status(400).json({ error: 'Usuario y contraseña son requeridos.' });
        }
        const hashedPassword = await bcrypt.hash(password, 10);
        db.run('INSERT INTO users (username, password) VALUES (?, ?)', [username, hashedPassword], function(err) {
            if (err) {
                if (err.message.includes('UNIQUE constraint failed: users.username')) {
                    return res.status(400).json({ error: 'El nombre de usuario ya está en uso.' });
                }
                console.error("Error al registrar usuario en DB:", err.message);
                return res.status(500).json({ error: 'Error al registrar usuario. Inténtalo de nuevo.' });
            }
            res.status(201).json({ message: 'Usuario registrado con éxito.' });
        });
    } catch (error) {
        console.error("Error en la ruta de registro:", error.message);
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Ruta de inicio de sesión
app.post('/api/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        if (!username || !password) {
            return res.status(400).json({ error: 'Usuario y contraseña son requeridos.' });
        }
        db.get('SELECT * FROM users WHERE username = ?', [username], async (err, user) => {
            if (err) {
                console.error("Error al buscar usuario en DB:", err.message);
                return res.status(500).json({ error: 'Error del servidor.' });
            }
            if (!user) {
                return res.status(400).json({ error: 'Usuario o contraseña incorrectos.' });
            }
            const isMatch = await bcrypt.compare(password, user.password);
            if (!isMatch) {
                return res.status(400).json({ error: 'Usuario o contraseña incorrectos.' });
            }
            const token = jwt.sign({ id: user.id }, 'CLAVE_SECRETA', { expiresIn: '1h' });
            res.json({ token, message: 'Inicio de sesión exitoso.', user: { username: user.username, balance: user.balance } });
        });
    } catch (error) {
        console.error("[LOGIN ERROR] Error en la ruta de login:", error.message);
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Ruta para hacer una apuesta
app.post('/api/place-bet', auth, (req, res) => {
    try {
        const { matchId, amount, odds, team } = req.body;
        if (!matchId || !amount || !odds || !team || amount <= 0) {
            return res.status(400).json({ error: 'Datos de apuesta incompletos o inválidos.' });
        }
        db.get('SELECT * FROM users WHERE id = ?', [req.user.id], (err, user) => {
            if (err) {
                console.error("Error al buscar usuario para apuesta:", err.message);
                return res.status(500).json({ error: 'Error del servidor.' });
            }
            if (!user) return res.status(404).json({ error: 'Usuario no encontrado.' });
            if (user.balance < amount) {
                return res.status(400).json({ error: 'Saldo insuficiente.' });
            }
            db.serialize(() => {
                db.run('BEGIN TRANSACTION;');
                const insertBetStmt = db.prepare('INSERT INTO bets (userId, matchId, amount, odds, team) VALUES (?, ?, ?, ?, ?)');
                insertBetStmt.run(user.id, matchId, amount, odds, team, function(err) {
                    if (err) {
                        console.error("Error al insertar apuesta:", err.message);
                        db.run('ROLLBACK;');
                        return res.status(500).json({ error: 'Error al procesar la apuesta.' });
                    }
                    insertBetStmt.finalize();
                    db.run('UPDATE users SET balance = balance - ? WHERE id = ?', [amount, user.id], function(err) {
                        if (err) {
                            console.error("Error al actualizar saldo:", err.message);
                            db.run('ROLLBACK;');
                            return res.status(500).json({ error: 'Error al actualizar el saldo.' });
                        }
                        db.run('COMMIT;', (commitErr) => {
                            if (commitErr) {
                                console.error("Error al hacer COMMIT:", commitErr.message);
                                return res.status(500).json({ error: 'Error interno del servidor.' });
                            }
                            res.status(201).json({ message: 'Apuesta realizada con éxito.' });
                        });
                    });
                });
            });
        });
    } catch (error) {
        console.error("Error en la ruta de apuesta:", error.message);
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Ruta para obtener los partidos (Mock Data)
app.get('/api/matches', (req, res) => {
    const mockMatches = [
        { id: 1, name: 'Team Liquid vs Team Spirit', teams: ['Team Liquid', 'Team Spirit'], odds: { 'Team Liquid': 1.6, 'Team Spirit': 2.2 }, status: 'upcoming' },
        { id: 2, name: 'Gaimin Gladiators vs LGD Gaming', teams: ['Gaimin Gladiators', 'LGD Gaming'], odds: { 'Gaimin Gladiators': 1.9, 'LGD Gaming': 2.0 }, status: 'upcoming' },
        { id: 3, name: 'Tundra Esports vs OG', teams: ['Tundra Esports', 'OG'], odds: { 'Tundra Esports': 1.75, 'OG': 2.10 }, status: 'upcoming' },
        { id: 4, name: 'Evil Geniuses vs Shopify Rebellion', teams: ['Evil Geniuses', 'Shopify Rebellion'], odds: { 'Evil Geniuses': 1.8, 'Shopify Rebellion': 2.05 }, status: 'upcoming' }
    ];
    res.json(mockMatches);
});

// Ruta para obtener datos del usuario logueado
app.get('/api/users/me', auth, (req, res) => {
    db.get('SELECT id, username, balance FROM users WHERE id = ?', [req.user.id], (err, user) => {
        if (err) {
            console.error(err.message);
            return res.status(500).json({ error: 'Error del servidor al obtener datos del usuario.' });
        }
        if (!user) {
            return res.status(404).json({ error: 'Usuario no encontrado.' });
        }
        res.json(user);
    });
});

// Ruta para obtener el historial de apuestas del usuario
app.get('/api/user/bets', auth, (req, res) => {
    db.all('SELECT * FROM bets WHERE userId = ? ORDER BY id DESC', [req.user.id], (err, bets) => {
        if (err) {
            console.error("Error al obtener historial de apuestas:", err.message);
            return res.status(500).json({ error: 'Error del servidor al obtener historial de apuestas.' });
        }
        res.json(bets);
    });
});

// Ruta para añadir fondos (simulada)
app.post('/api/add-funds', auth, (req, res) => {
    const { amount } = req.body;

    if (!amount || amount <= 0) {
        return res.status(400).json({ error: 'Monto inválido.' });
    }

    db.run('UPDATE users SET balance = balance + ? WHERE id = ?', [amount, req.user.id], function(err) {
        if (err) {
            console.error("Error al añadir fondos:", err.message);
            return res.status(500).json({ error: 'Error al añadir fondos.' });
        }
        res.status(200).json({ message: 'Fondos añadidos con éxito.' });
    });
});

// --- 3. INICIO DEL SERVIDOR ---

app.listen(PORT, () => {
    // 🚨 LÍNEA CLAVE 3: Asegúrate de que el servidor está en el puerto correcto.
    console.log(`API de apuestas ejecutándose en http://localhost:${PORT}`);
});