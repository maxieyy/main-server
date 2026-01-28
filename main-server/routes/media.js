const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { promisify } = require('util');
const { v4: uuidv4 } = require('uuid');
const db = require('../config/database');
const storageManager = require('../services/storageManager');
const hlsGenerator = require('../services/hlsGenerator');
const mediaProcessingQueue = require('../services/mediaProcessingQueue');
const logger = require('../config/logger');

const mkdir = promisify(fs.mkdir);

// Configure multer for file uploads
const storage = multer.diskStorage({
    destination: async (req, file, cb) => {
        const uploadDir = process.env.TEMP_UPLOAD_PATH || '/tmp/uploads';

        try {
            await mkdir(uploadDir, { recursive: true });
            cb(null, uploadDir);
        } catch (error) {
            cb(error);
        }
    },
    filename: (req, file, cb) => {
        const uniqueName = `${uuidv4()}${path.extname(file.originalname)}`;
        cb(null, uniqueName);
    },
});

const upload = multer({
    storage,
    limits: {
        fileSize: parseInt(process.env.MAX_UPLOAD_SIZE || '2147483648'), // 2GB default
    },
    fileFilter: (req, file, cb) => {
        // Accept video, audio, and document files
        const allowedMimes = [
            'video/',
            'audio/',
            'application/pdf',
            'application/msword',
            'application/vnd.openxmlformats',
            'text/',
        ];

        const isAllowed = allowedMimes.some(mime => file.mimetype.startsWith(mime));

        if (isAllowed) {
            cb(null, true);
        } else {
            cb(new Error('Invalid file type'));
        }
    },
});

/**
 * POST /api/media/upload - Upload media file
 */
router.post('/upload', upload.single('file'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({
                success: false,
                error: 'No file uploaded',
            });
        }

        const { title, description, tags } = req.body;
        const file = req.file;

        // Determine file type
        let fileType = 'document';
        if (file.mimetype.startsWith('video/')) fileType = 'video';
        else if (file.mimetype.startsWith('audio/')) fileType = 'audio';

        // Select best VPS server
        const server = await storageManager.selectBestServer(file.size);

        // Get media metadata
        let duration = null;
        if (fileType === 'video' || fileType === 'audio') {
            try {
                const metadata = await hlsGenerator.getMediaInfo(file.path);
                duration = Math.round(metadata.format.duration);
            } catch (err) {
                logger.warn('Failed to get media metadata:', err.message);
            }
        }

        // Create media file record
        const result = await db.query(`
      INSERT INTO media_files (
        filename, original_filename, file_type, file_size, 
        mime_type, title, description, vps_server_id, 
        storage_path, duration, tags, status
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING *
    `, [
            file.filename,
            file.originalname,
            fileType,
            file.size,
            file.mimetype,
            title || file.originalname,
            description || '',
            server.id,
            file.path,
            duration,
            tags ? (Array.isArray(tags) ? tags : tags.split(',')) : [],
            'pending',
        ]);

        const mediaFile = result.rows[0];

        // Update server storage
        await storageManager.updateStorageUsage(server.id, file.size);

        // Queue for processing if video or audio
        if (fileType === 'video' || fileType === 'audio') {
            await mediaProcessingQueue.add({
                mediaId: mediaFile.id,
                filePath: file.path,
                fileType,
            });

            logger.info(`Queued ${fileType} for processing: ${mediaFile.id}`);
        } else {
            // Mark as ready if document
            await db.query(
                'UPDATE media_files SET status = $1 WHERE id = $2',
                ['ready', mediaFile.id]
            );
        }

        res.status(201).json({
            success: true,
            message: 'File uploaded successfully',
            data: mediaFile,
        });
    } catch (error) {
        logger.error('Error uploading file:', error);

        // Clean up uploaded file on error
        if (req.file) {
            try {
                fs.unlinkSync(req.file.path);
            } catch (err) {
                logger.error('Failed to delete uploaded file:', err);
            }
        }

        if (error.message === 'No available VPS server with sufficient storage') {
            return res.status(507).json({
                success: false,
                error: 'Insufficient storage space',
            });
        }

        res.status(500).json({
            success: false,
            error: error.message || 'Failed to upload file',
        });
    }
});

/**
 * GET /api/media - List all media files
 */
router.get('/', async (req, res) => {
    try {
        const { type, status, limit = 50, offset = 0 } = req.query;

        let query = 'SELECT * FROM media_files WHERE 1=1';
        const params = [];
        let paramIndex = 1;

        if (type) {
            query += ` AND file_type = $${paramIndex}`;
            params.push(type);
            paramIndex++;
        }

        if (status) {
            query += ` AND status = $${paramIndex}`;
            params.push(status);
            paramIndex++;
        }

        query += ` ORDER BY upload_date DESC LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
        params.push(parseInt(limit), parseInt(offset));

        const result = await db.query(query, params);

        // Get total count
        let countQuery = 'SELECT COUNT(*) FROM media_files WHERE 1=1';
        const countParams = [];
        let countIndex = 1;

        if (type) {
            countQuery += ` AND file_type = $${countIndex}`;
            countParams.push(type);
            countIndex++;
        }

        if (status) {
            countQuery += ` AND status = $${countIndex}`;
            countParams.push(status);
        }

        const countResult = await db.query(countQuery, countParams);

        res.json({
            success: true,
            data: result.rows,
            pagination: {
                total: parseInt(countResult.rows[0].count),
                limit: parseInt(limit),
                offset: parseInt(offset),
            },
        });
    } catch (error) {
        logger.error('Error fetching media files:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch media files',
        });
    }
});

/**
 * GET /api/media/:id - Get specific media file
 */
router.get('/:id', async (req, res) => {
    try {
        const result = await db.query(`
      SELECT 
        mf.*,
        vs.server_name,
        vs.ip_address,
        (SELECT json_agg(hv) FROM hls_variants hv WHERE hv.media_file_id = mf.id) as variants
      FROM media_files mf
      LEFT JOIN vps_servers vs ON mf.vps_server_id = vs.id
      WHERE mf.id = $1
    `, [req.params.id]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                error: 'Media file not found',
            });
        }

        res.json({
            success: true,
            data: result.rows[0],
        });
    } catch (error) {
        logger.error('Error fetching media file:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch media file',
        });
    }
});

/**
 * PUT /api/media/:id - Update media metadata
 */
router.put('/:id', async (req, res) => {
    try {
        const { title, description, tags } = req.body;

        const result = await db.query(`
      UPDATE media_files 
      SET 
        title = COALESCE($1, title),
        description = COALESCE($2, description),
        tags = COALESCE($3, tags)
      WHERE id = $4
      RETURNING *
    `, [title, description, tags, req.params.id]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                error: 'Media file not found',
            });
        }

        res.json({
            success: true,
            data: result.rows[0],
        });
    } catch (error) {
        logger.error('Error updating media file:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to update media file',
        });
    }
});

/**
 * DELETE /api/media/:id - Delete media file
 */
router.delete('/:id', async (req, res) => {
    try {
        const mediaResult = await db.query(
            'SELECT * FROM media_files WHERE id = $1',
            [req.params.id]
        );

        if (mediaResult.rows.length === 0) {
            return res.status(404).json({
                success: false,
                error: 'Media file not found',
            });
        }

        const media = mediaResult.rows[0];

        // Delete from database (cascades to variants and replicas)
        await db.query('DELETE FROM media_files WHERE id = $1', [req.params.id]);

        // Update server storage
        await storageManager.updateStorageUsage(media.vps_server_id, -media.file_size);

        // TODO: Delete files from storage and CDN

        logger.info(`Deleted media file: ${req.params.id}`);

        res.json({
            success: true,
            message: 'Media file deleted successfully',
        });
    } catch (error) {
        logger.error('Error deleting media file:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to delete media file',
        });
    }
});

/**
 * GET /api/media/search - Search media files
 */
router.get('/search/query', async (req, res) => {
    try {
        const { q, type, limit = 50 } = req.query;

        if (!q) {
            return res.status(400).json({
                success: false,
                error: 'Search query is required',
            });
        }

        let query = `
      SELECT * FROM media_files 
      WHERE (
        title ILIKE $1 OR 
        description ILIKE $1 OR 
        original_filename ILIKE $1 OR
        $2 = ANY(tags)
      )
    `;
        const params = [`%${q}%`, q];

        if (type) {
            query += ' AND file_type = $3';
            params.push(type);
        }

        query += ` ORDER BY upload_date DESC LIMIT $${params.length + 1}`;
        params.push(parseInt(limit));

        const result = await db.query(query, params);

        res.json({
            success: true,
            data: result.rows,
            count: result.rows.length,
        });
    } catch (error) {
        logger.error('Error searching media files:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to search media files',
        });
    }
});

/**
 * GET /api/media/:id/stream - Get streaming URL
 */
router.get('/:id/stream', async (req, res) => {
    try {
        const result = await db.query(
            'SELECT hls_master_playlist, bunny_cdn_url, status FROM media_files WHERE id = $1',
            [req.params.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                error: 'Media file not found',
            });
        }

        const media = result.rows[0];

        if (media.status !== 'ready') {
            return res.status(425).json({
                success: false,
                error: 'Media file is still processing',
                status: media.status,
            });
        }

        if (!media.hls_master_playlist) {
            return res.status(404).json({
                success: false,
                error: 'Streaming URL not available',
            });
        }

        res.json({
            success: true,
            streamUrl: media.hls_master_playlist,
            cdnUrl: media.bunny_cdn_url,
        });
    } catch (error) {
        logger.error('Error getting stream URL:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to get stream URL',
        });
    }
});

module.exports = router;
