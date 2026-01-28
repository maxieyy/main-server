const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
require('dotenv').config();

const db = require('./config/database');
const logger = require('./config/logger');
const vpsHealthMonitor = require('./services/vpsHealthMonitor');

// Import routes
const mediaRoutes = require('./routes/media');
const vpsRoutes = require('./routes/vps');
const migrationRoutes = require('./routes/migration');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(helmet({
    contentSecurityPolicy: false, // Allow loading CDN resources
}));

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Rate limiting
const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100, // Limit each IP to 100 requests per windowMs
    message: 'Too many requests from this IP, please try again later.',
});

app.use('/api/', limiter);

// Serve static files (admin dashboard)
app.use(express.static(path.join(__dirname, 'public')));

// API Routes
app.use('/api/media', mediaRoutes);
app.use('/api/vps', vpsRoutes);
app.use('/api/migration', migrationRoutes);

// Health check endpoint
app.get('/health', async (req, res) => {
    try {
        // Check database connection
        await db.query('SELECT NOW()');

        res.json({
            status: 'healthy',
            timestamp: new Date().toISOString(),
            uptime: process.uptime(),
            storage: {
                // This would be actual disk space check in production
                total: 42949672960, // 40GB
                used: 0,
                available: 42949672960,
            },
        });
    } catch (error) {
        res.status(503).json({
            status: 'unhealthy',
            error: error.message,
        });
    }
});

// API status endpoint
app.get('/api/status', async (req, res) => {
    try {
        const stats = await vpsHealthMonitor.getHealthStatistics();

        res.json({
            success: true,
            api_version: '1.0.0',
            timestamp: new Date().toISOString(),
            database: 'connected',
            servers: stats,
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            error: error.message,
        });
    }
});

// Catch-all route for SPA
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Error handling middleware
app.use((err, req, res, next) => {
    logger.error('Unhandled error:', err);

    if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
            success: false,
            error: 'File size exceeds maximum allowed size',
        });
    }

    res.status(500).json({
        success: false,
        error: process.env.NODE_ENV === 'production'
            ? 'Internal server error'
            : err.message,
    });
});

// Start server
async function startServer() {
    try {
        // Test database connection
        await db.query('SELECT NOW()');
        logger.info('✅ Database connection established');

        // Start VPS health monitor
        vpsHealthMonitor.start();

        // Start Express server
        app.listen(PORT, '0.0.0.0', () => {
            logger.info(`🚀 Server running on port ${PORT}`);
            logger.info(`📊 Admin dashboard: http://localhost:${PORT}`);
            logger.info(`🔗 API endpoint: http://localhost:${PORT}/api`);
        });
    } catch (error) {
        logger.error('Failed to start server:', error);
        process.exit(1);
    }
}

// Handle graceful shutdown
process.on('SIGTERM', () => {
    logger.info('SIGTERM signal received: closing HTTP server');
    process.exit(0);
});

process.on('SIGINT', () => {
    logger.info('SIGINT signal received: closing HTTP server');
    process.exit(0);
});

startServer();

module.exports = app;
