const db = require('../config/database');
const axios = require('axios');
const logger = require('../config/logger');

class StorageManager {
    /**
     * Select best VPS server for new file upload based on available space
     */
    async selectBestServer(fileSize) {
        try {
            const result = await db.query(`
        SELECT * FROM vps_servers 
        WHERE status = 'active' 
        AND health_status = 'healthy'
        AND (total_storage - used_storage) > $1
        ORDER BY used_storage ASC
        LIMIT 1
      `, [fileSize]);

            if (result.rows.length === 0) {
                throw new Error('No available VPS server with sufficient storage');
            }

            return result.rows[0];
        } catch (error) {
            logger.error('Error selecting best server:', error);
            throw error;
        }
    }

    /**
     * Update storage usage for a VPS server
     */
    async updateStorageUsage(serverId, sizeChange) {
        try {
            await db.query(`
        UPDATE vps_servers 
        SET used_storage = used_storage + $1
        WHERE id = $2
      `, [sizeChange, serverId]);
        } catch (error) {
            logger.error('Error updating storage usage:', error);
            throw error;
        }
    }

    /**
     * Get storage statistics for a server
     */
    async getServerStorage(serverId) {
        try {
            const result = await db.query(`
        SELECT 
          server_name,
          ip_address,
          total_storage,
          used_storage,
          (total_storage - used_storage) as available_storage,
          ROUND((used_storage::numeric / total_storage::numeric) * 100, 2) as usage_percentage
        FROM vps_servers
        WHERE id = $1
      `, [serverId]);

            return result.rows[0];
        } catch (error) {
            logger.error('Error getting server storage:', error);
            throw error;
        }
    }

    /**
     * Get all servers with storage statistics
     */
    async getAllServersStorage() {
        try {
            const result = await db.query(`
        SELECT 
          id,
          server_name,
          ip_address,
          subdomain,
          total_storage,
          used_storage,
          (total_storage - used_storage) as available_storage,
          ROUND((used_storage::numeric / total_storage::numeric) * 100, 2) as usage_percentage,
          status,
          health_status,
          expiry_date,
          api_endpoint
        FROM vps_servers
        ORDER BY created_at ASC
      `);

            return result.rows;
        } catch (error) {
            logger.error('Error getting all servers storage:', error);
            throw error;
        }
    }

    /**
     * Create file replica on another server
     */
    async createReplica(mediaFileId, targetServerId, sourcePath) {
        try {
            const server = await db.query(
                'SELECT * FROM vps_servers WHERE id = $1',
                [targetServerId]
            );

            if (server.rows.length === 0) {
                throw new Error('Target server not found');
            }

            // In production, this would copy the file to the target server
            // For now, we'll just record the replica in the database
            const result = await db.query(`
        INSERT INTO file_replicas (media_file_id, vps_server_id, storage_path, is_primary)
        VALUES ($1, $2, $3, $4)
        RETURNING *
      `, [mediaFileId, targetServerId, sourcePath, false]);

            logger.info(`Created replica for media file ${mediaFileId} on server ${targetServerId}`);
            return result.rows[0];
        } catch (error) {
            logger.error('Error creating replica:', error);
            throw error;
        }
    }

    /**
     * Get servers expiring soon (within warning days)
     */
    async getExpiringSoonServers(warningDays = 7) {
        try {
            const result = await db.query(`
        SELECT * FROM vps_servers
        WHERE status = 'active'
        AND expiry_date <= NOW() + INTERVAL '${warningDays} days'
        AND expiry_date > NOW()
        ORDER BY expiry_date ASC
      `);

            return result.rows;
        } catch (error) {
            logger.error('Error getting expiring servers:', error);
            throw error;
        }
    }

    /**
     * Get files stored on a specific server
     */
    async getFilesOnServer(serverId) {
        try {
            const result = await db.query(`
        SELECT 
          mf.*,
          COALESCE(
            (SELECT COUNT(*) FROM file_replicas WHERE media_file_id = mf.id),
            0
          ) as replica_count
        FROM media_files mf
        WHERE mf.vps_server_id = $1
        OR EXISTS (
          SELECT 1 FROM file_replicas fr 
          WHERE fr.media_file_id = mf.id 
          AND fr.vps_server_id = $1
        )
        ORDER BY mf.upload_date DESC
      `, [serverId]);

            return result.rows;
        } catch (error) {
            logger.error('Error getting files on server:', error);
            throw error;
        }
    }
}

module.exports = new StorageManager();
