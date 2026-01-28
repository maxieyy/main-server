const express = require('express');
const router = express.Router();
const db = require('../config/database');
const storageManager = require('../services/storageManager');
const healthMonitor = require('../services/vpsHealthMonitor');
const logger = require('../config/logger');

/**
 * GET /api/vps - List all VPS servers
 */
router.get('/', async (req, res) => {
    try {
        const servers = await storageManager.getAllServersStorage();
        res.json({
            success: true,
            data: servers,
        });
    } catch (error) {
        logger.error('Error fetching VPS servers:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch VPS servers',
        });
    }
});

/**
 * POST /api/vps - Add new VPS server
 */
router.post('/', async (req, res) => {
    try {
        const {
            server_name,
            ip_address,
            subdomain,
            total_storage,
            expiry_date,
            api_endpoint,
        } = req.body;

        // Validate required fields
        if (!server_name || !ip_address || !subdomain || !expiry_date || !api_endpoint) {
            return res.status(400).json({
                success: false,
                error: 'Missing required fields',
            });
        }

        const result = await db.query(`
      INSERT INTO vps_servers (
        server_name, ip_address, subdomain, total_storage, 
        expiry_date, api_endpoint, ssl_enabled
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING *
    `, [
            server_name,
            ip_address,
            subdomain,
            total_storage || 42949672960, // Default 40GB
            expiry_date,
            api_endpoint,
            true,
        ]);

        logger.info(`Added new VPS server: ${server_name} (${ip_address})`);

        res.status(201).json({
            success: true,
            data: result.rows[0],
        });
    } catch (error) {
        logger.error('Error adding VPS server:', error);

        if (error.code === '23505') {
            return res.status(409).json({
                success: false,
                error: 'Server with this IP or subdomain already exists',
            });
        }

        res.status(500).json({
            success: false,
            error: 'Failed to add VPS server',
        });
    }
});

/**
 * GET /api/vps/:id - Get specific VPS server
 */
router.get('/:id', async (req, res) => {
    try {
        const result = await db.query(
            'SELECT * FROM vps_servers WHERE id = $1',
            [req.params.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                error: 'Server not found',
            });
        }

        res.json({
            success: true,
            data: result.rows[0],
        });
    } catch (error) {
        logger.error('Error fetching VPS server:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch VPS server',
        });
    }
});

/**
 * PUT /api/vps/:id - Update VPS server
 */
router.put('/:id', async (req, res) => {
    try {
        const { server_name, total_storage, expiry_date, status } = req.body;

        const result = await db.query(`
      UPDATE vps_servers 
      SET 
        server_name = COALESCE($1, server_name),
        total_storage = COALESCE($2, total_storage),
        expiry_date = COALESCE($3, expiry_date),
        status = COALESCE($4, status)
      WHERE id = $5
      RETURNING *
    `, [server_name, total_storage, expiry_date, status, req.params.id]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                error: 'Server not found',
            });
        }

        logger.info(`Updated VPS server: ${req.params.id}`);

        res.json({
            success: true,
            data: result.rows[0],
        });
    } catch (error) {
        logger.error('Error updating VPS server:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to update VPS server',
        });
    }
});

/**
 * DELETE /api/vps/:id - Remove VPS server
 */
router.delete('/:id', async (req, res) => {
    try {
        // Check if server has files
        const filesCount = await db.query(
            'SELECT COUNT(*) FROM media_files WHERE vps_server_id = $1',
            [req.params.id]
        );

        if (parseInt(filesCount.rows[0].count) > 0) {
            return res.status(400).json({
                success: false,
                error: 'Cannot delete server with existing files. Please migrate files first.',
            });
        }

        await db.query('DELETE FROM vps_servers WHERE id = $1', [req.params.id]);

        logger.info(`Deleted VPS server: ${req.params.id}`);

        res.json({
            success: true,
            message: 'Server deleted successfully',
        });
    } catch (error) {
        logger.error('Error deleting VPS server:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to delete VPS server',
        });
    }
});

/**
 * GET /api/vps/:id/health - Get server health status
 */
router.get('/:id/health', async (req, res) => {
    try {
        await healthMonitor.checkServer(req.params.id);

        const result = await db.query(
            'SELECT health_status, last_health_check FROM vps_servers WHERE id = $1',
            [req.params.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                error: 'Server not found',
            });
        }

        res.json({
            success: true,
            data: result.rows[0],
        });
    } catch (error) {
        logger.error('Error checking server health:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to check server health',
        });
    }
});

/**
 * GET /api/vps/:id/storage - Get storage statistics
 */
router.get('/:id/storage', async (req, res) => {
    try {
        const storage = await storageManager.getServerStorage(req.params.id);

        if (!storage) {
            return res.status(404).json({
                success: false,
                error: 'Server not found',
            });
        }

        res.json({
            success: true,
            data: storage,
        });
    } catch (error) {
        logger.error('Error getting storage statistics:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to get storage statistics',
        });
    }
});

/**
 * GET /api/vps/:id/files - Get files on server
 */
router.get('/:id/files', async (req, res) => {
    try {
        const files = await storageManager.getFilesOnServer(req.params.id);

        res.json({
            success: true,
            data: files,
        });
    } catch (error) {
        logger.error('Error getting server files:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to get server files',
        });
    }
});

/**
 * GET /api/vps/stats/overview - Get overall statistics
 */
router.get('/stats/overview', async (req, res) => {
    try {
        const stats = await healthMonitor.getHealthStatistics();

        res.json({
            success: true,
            data: stats,
        });
    } catch (error) {
        logger.error('Error getting overview statistics:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to get overview statistics',
        });
    }
});

module.exports = router;
