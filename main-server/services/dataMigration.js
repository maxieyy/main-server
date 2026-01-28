const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { promisify } = require('util');
const db = require('../config/database');
const logger = require('../config/logger');
const storageManager = require('./storageManager');

const readFile = promisify(fs.readFile);
const writeFile = promisify(fs.writeFile);
const mkdir = promisify(fs.mkdir);

class DataMigration {
    /**
     * Start migration from one server to another
     */
    async startMigration(sourceServerId, targetServerId) {
        try {
            // Create migration job
            const jobResult = await db.query(`
        INSERT INTO migration_jobs (source_server_id, target_server_id, status)
        VALUES ($1, $2, 'pending')
        RETURNING *
      `, [sourceServerId, targetServerId]);

            const job = jobResult.rows[0];

            // Get all files on source server
            const files = await storageManager.getFilesOnServer(sourceServerId);

            await db.query(`
        UPDATE migration_jobs 
        SET total_files = $1, status = 'running', started_at = NOW()
        WHERE id = $2
      `, [files.length, job.id]);

            // Start migration in background
            setImmediate(() => this.performMigration(job.id, files, sourceServerId, targetServerId));

            logger.info(`Started migration job ${job.id} from server ${sourceServerId} to ${targetServerId}`);

            return job;
        } catch (error) {
            logger.error('Error starting migration:', error);
            throw error;
        }
    }

    /**
     * Perform actual migration
     */
    async performMigration(jobId, files, sourceServerId, targetServerId) {
        let migratedCount = 0;

        try {
            const sourceServer = await db.query('SELECT * FROM vps_servers WHERE id = $1', [sourceServerId]);
            const targetServer = await db.query('SELECT * FROM vps_servers WHERE id = $1', [targetServerId]);

            if (sourceServer.rows.length === 0 || targetServer.rows.length === 0) {
                throw new Error('Source or target server not found');
            }

            for (const file of files) {
                try {
                    await this.migrateFile(file, sourceServer.rows[0], targetServer.rows[0]);
                    migratedCount++;

                    await db.query(`
            UPDATE migration_jobs 
            SET migrated_files = $1
            WHERE id = $2
          `, [migratedCount, jobId]);

                    logger.info(`Migrated file ${file.id} (${migratedCount}/${files.length})`);
                } catch (fileError) {
                    logger.error(`Error migrating file ${file.id}:`, fileError);
                }
            }

            await db.query(`
        UPDATE migration_jobs 
        SET status = 'completed', completed_at = NOW()
        WHERE id = $1
      `, [jobId]);

            logger.info(`Migration job ${jobId} completed successfully`);
        } catch (error) {
            logger.error(`Migration job ${jobId} failed:`, error);

            await db.query(`
        UPDATE migration_jobs 
        SET status = 'failed', error_message = $1, completed_at = NOW()
        WHERE id = $2
      `, [error.message, jobId]);
        }
    }

    /**
     * Migrate a single file
     */
    async migrateFile(file, sourceServer, targetServer) {
        try {
            // Download file from source server
            const downloadUrl = `${sourceServer.api_endpoint}/files/${file.id}`;

            const response = await axios.get(downloadUrl, {
                responseType: 'arraybuffer',
                timeout: 300000, // 5 minutes
            });

            const fileContent = response.data;

            // Upload to target server
            const uploadUrl = `${targetServer.api_endpoint}/upload`;

            const FormData = require('form-data');
            const formData = new FormData();
            formData.append('file', Buffer.from(fileContent), {
                filename: file.filename,
                contentType: file.mime_type,
            });
            formData.append('metadata', JSON.stringify({
                original_filename: file.original_filename,
                title: file.title,
                description: file.description,
                tags: file.tags,
            }));

            await axios.post(uploadUrl, formData, {
                headers: formData.getHeaders(),
                timeout: 300000,
            });

            // Create replica record
            await storageManager.createReplica(
                file.id,
                targetServer.id,
                file.storage_path
            );

            // Update storage usage
            await storageManager.updateStorageUsage(targetServer.id, file.file_size);

            return { success: true };
        } catch (error) {
            logger.error(`Error migrating file ${file.id}:`, error.message);
            throw error;
        }
    }

    /**
     * Get migration job status
     */
    async getMigrationStatus(jobId) {
        try {
            const result = await db.query(`
        SELECT 
          mj.*,
          ss.server_name as source_name,
          ts.server_name as target_name,
          CASE 
            WHEN mj.total_files > 0 
            THEN ROUND((mj.migrated_files::numeric / mj.total_files::numeric) * 100, 2)
            ELSE 0
          END as progress_percentage
        FROM migration_jobs mj
        LEFT JOIN vps_servers ss ON mj.source_server_id = ss.id
        LEFT JOIN vps_servers ts ON mj.target_server_id = ts.id
        WHERE mj.id = $1
      `, [jobId]);

            if (result.rows.length === 0) {
                throw new Error('Migration job not found');
            }

            return result.rows[0];
        } catch (error) {
            logger.error('Error getting migration status:', error);
            throw error;
        }
    }

    /**
     * Cancel ongoing migration
     */
    async cancelMigration(jobId) {
        try {
            await db.query(`
        UPDATE migration_jobs 
        SET status = 'cancelled', completed_at = NOW()
        WHERE id = $1 AND status = 'running'
      `, [jobId]);

            logger.info(`Migration job ${jobId} cancelled`);
            return { success: true };
        } catch (error) {
            logger.error('Error cancelling migration:', error);
            throw error;
        }
    }

    /**
     * Get all migration jobs
     */
    async getAllMigrations() {
        try {
            const result = await db.query(`
        SELECT 
          mj.*,
          ss.server_name as source_name,
          ts.server_name as target_name,
          CASE 
            WHEN mj.total_files > 0 
            THEN ROUND((mj.migrated_files::numeric / mj.total_files::numeric) * 100, 2)
            ELSE 0
          END as progress_percentage
        FROM migration_jobs mj
        LEFT JOIN vps_servers ss ON mj.source_server_id = ss.id
        LEFT JOIN vps_servers ts ON mj.target_server_id = ts.id
        ORDER BY mj.created_at DESC
        LIMIT 50
      `);

            return result.rows;
        } catch (error) {
            logger.error('Error getting all migrations:', error);
            throw error;
        }
    }
}

module.exports = new DataMigration();
