const express = require('express');
const router = express.Router();
const dataMigration = require('../services/dataMigration');
const logger = require('../config/logger');

/**
 * POST /api/migration/start - Start migration from one server to another
 */
router.post('/start', async (req, res) => {
    try {
        const { source_server_id, target_server_id } = req.body;

        if (!source_server_id || !target_server_id) {
            return res.status(400).json({
                success: false,
                error: 'Source and target server IDs are required',
            });
        }

        if (source_server_id === target_server_id) {
            return res.status(400).json({
                success: false,
                error: 'Source and target servers must be different',
            });
        }

        const job = await dataMigration.startMigration(source_server_id, target_server_id);

        res.status(202).json({
            success: true,
            message: 'Migration started',
            data: job,
        });
    } catch (error) {
        logger.error('Error starting migration:', error);
        res.status(500).json({
            success: false,
            error: error.message || 'Failed to start migration',
        });
    }
});

/**
 * GET /api/migration/:id/status - Get migration job status
 */
router.get('/:id/status', async (req, res) => {
    try {
        const status = await dataMigration.getMigrationStatus(req.params.id);

        res.json({
            success: true,
            data: status,
        });
    } catch (error) {
        logger.error('Error getting migration status:', error);

        if (error.message === 'Migration job not found') {
            return res.status(404).json({
                success: false,
                error: 'Migration job not found',
            });
        }

        res.status(500).json({
            success: false,
            error: 'Failed to get migration status',
        });
    }
});

/**
 * POST /api/migration/:id/cancel - Cancel migration
 */
router.post('/:id/cancel', async (req, res) => {
    try {
        await dataMigration.cancelMigration(req.params.id);

        res.json({
            success: true,
            message: 'Migration cancelled successfully',
        });
    } catch (error) {
        logger.error('Error cancelling migration:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to cancel migration',
        });
    }
});

/**
 * GET /api/migration - Get all migration jobs
 */
router.get('/', async (req, res) => {
    try {
        const migrations = await dataMigration.getAllMigrations();

        res.json({
            success: true,
            data: migrations,
        });
    } catch (error) {
        logger.error('Error getting migrations:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to get migrations',
        });
    }
});

module.exports = router;
