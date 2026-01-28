const Bull = require('bull');
const path = require('path');
const fs = require('fs');
const { promisify } = require('util');
const db = require('../config/database');
const hlsGenerator = require('./hlsGenerator');
const { uploadDirectoryToBunny } = require('../config/bunny');
const logger = require('../config/logger');

const unlink = promisify(fs.unlink);
const rmdir = promisify(fs.rmdir);

// Create job queue
const mediaProcessingQueue = new Bull('media-processing', {
    redis: {
        host: process.env.REDIS_HOST || 'localhost',
        port: process.env.REDIS_PORT || 6379,
        password: process.env.REDIS_PASSWORD || undefined,
    },
});

/**
 * Process media files (transcode to HLS and upload to CDN)
 */
mediaProcessingQueue.process(async (job) => {
    const { mediaId, filePath, fileType } = job.data;

    try {
        logger.info(`Processing media file: ${mediaId}`);

        // Update status to processing
        await db.query(
            'UPDATE media_files SET status = $1 WHERE id = $2',
            ['processing', mediaId]
        );

        const outputDir = path.join(
            process.env.STORAGE_BASE_PATH || '/var/media-storage',
            'hls',
            mediaId
        );

        let hlsResult;
        let thumbnail = null;

        // Generate HLS based on file type
        if (fileType === 'video') {
            // Extract thumbnail
            const thumbnailPath = path.join(outputDir, 'thumbnail.jpg');
            try {
                await hlsGenerator.extractThumbnail(filePath, thumbnailPath);
                thumbnail = thumbnailPath;
            } catch (err) {
                logger.warn('Failed to extract thumbnail:', err.message);
            }

            // Generate HLS variants
            hlsResult = await hlsGenerator.generateHLS(filePath, outputDir, mediaId);
        } else if (fileType === 'audio') {
            hlsResult = await hlsGenerator.generateAudioHLS(filePath, outputDir, mediaId);
        } else {
            // For documents, just move to storage
            await db.query(
                'UPDATE media_files SET status = $1 WHERE id = $2',
                ['ready', mediaId]
            );
            return { success: true, type: 'document' };
        }

        // Upload HLS files to Bunny CDN
        const cdnUploadPath = `media/${mediaId}`;
        await uploadDirectoryToBunny(outputDir, cdnUploadPath);

        const bunnyPullZoneUrl = process.env.BUNNY_PULL_ZONE_URL;
        const masterPlaylistUrl = `${bunnyPullZoneUrl}/${cdnUploadPath}/master.m3u8`;
        const thumbnailUrl = thumbnail ? `${bunnyPullZoneUrl}/${cdnUploadPath}/thumbnail.jpg` : null;

        // Save HLS variants to database
        for (const variant of hlsResult.variants) {
            await db.query(`
        INSERT INTO hls_variants (media_file_id, quality, resolution, bitrate, playlist_url, segment_path)
        VALUES ($1, $2, $3, $4, $5, $6)
      `, [
                mediaId,
                variant.quality,
                variant.resolution || '',
                variant.bitrate,
                `${bunnyPullZoneUrl}/${cdnUploadPath}/${variant.quality}/playlist.m3u8`,
                variant.segmentPath,
            ]);
        }

        // Update media file with HLS info
        await db.query(`
      UPDATE media_files 
      SET 
        hls_master_playlist = $1,
        bunny_cdn_url = $2,
        thumbnail_url = $3,
        status = $4
      WHERE id = $5
    `, [masterPlaylistUrl, bunnyPullZoneUrl, thumbnailUrl, 'ready', mediaId]);

        // Clean up original file
        try {
            await unlink(filePath);
        } catch (err) {
            logger.warn('Failed to delete original file:', err.message);
        }

        logger.info(`Successfully processed media file: ${mediaId}`);

        return {
            success: true,
            masterPlaylist: masterPlaylistUrl,
            variants: hlsResult.variants.length,
        };
    } catch (error) {
        logger.error(`Error processing media file ${mediaId}:`, error);

        // Update status to failed
        await db.query(
            'UPDATE media_files SET status = $1 WHERE id = $2',
            ['failed', mediaId]
        );

        throw error;
    }
});

// Log queue events
mediaProcessingQueue.on('completed', (job, result) => {
    logger.info(`Job ${job.id} completed:`, result);
});

mediaProcessingQueue.on('failed', (job, err) => {
    logger.error(`Job ${job.id} failed:`, err.message);
});

module.exports = mediaProcessingQueue;
