const cron = require('node-cron');
const axios = require('axios');
const db = require('../config/database');
const logger = require('../config/logger');
const storageManager = require('./storageManager');

class VPSHealthMonitor {
    constructor() {
        this.isRunning = false;
    }

    /**
     * Start health monitoring with cron job
     */
    start() {
        if (this.isRunning) {
            logger.warn('Health monitor is already running');
            return;
        }

        // Run every 5 minutes
        cron.schedule('*/5 * * * *', async () => {
            await this.checkAllServers();
        });

        // Check expiring servers daily at 9 AM
        cron.schedule('0 9 * * *', async () => {
            await this.checkExpiringServers();
        });

        this.isRunning = true;
        logger.info('🏥 VPS Health Monitor started');
    }

    /**
     * Check health of all VPS servers
     */
    async checkAllServers() {
        try {
            const servers = await db.query(`
        SELECT * FROM vps_servers WHERE status = 'active'
      `);

            for (const server of servers.rows) {
                await this.checkServerHealth(server);
            }

            logger.info(`Health check completed for ${servers.rows.length} servers`);
        } catch (error) {
            logger.error('Error checking all servers:', error);
        }
    }

    /**
     * Check health of a single server
     */
    async checkServerHealth(server) {
        try {
            const healthUrl = `${server.api_endpoint}/health`;

            const response = await axios.get(healthUrl, {
                timeout: 10000,
                validateStatus: () => true, // Don't throw on any status
            });

            let healthStatus = 'unhealthy';
            let usedStorage = server.used_storage;

            if (response.status === 200 && response.data) {
                healthStatus = 'healthy';
                if (response.data.storage) {
                    usedStorage = response.data.storage.used || server.used_storage;
                }
            }

            await db.query(`
        UPDATE vps_servers 
        SET 
          health_status = $1,
          used_storage = $2,
          last_health_check = NOW()
        WHERE id = $3
      `, [healthStatus, usedStorage, server.id]);

            logger.info(`Server ${server.server_name} (${server.ip_address}): ${healthStatus}`);
        } catch (error) {
            logger.error(`Health check failed for server ${server.server_name}:`, error.message);

            await db.query(`
        UPDATE vps_servers 
        SET 
          health_status = 'unhealthy',
          last_health_check = NOW()
        WHERE id = $1
      `, [server.id]);
        }
    }

    /**
     * Check for servers expiring soon and send alerts
     */
    async checkExpiringServers() {
        try {
            const warningDays = parseInt(process.env.EXPIRY_WARNING_DAYS || '7');
            const expiringServers = await storageManager.getExpiringSoonServers(warningDays);

            if (expiringServers.length > 0) {
                logger.warn(`⚠️  ${expiringServers.length} server(s) expiring soon:`);

                for (const server of expiringServers) {
                    const daysRemaining = Math.ceil(
                        (new Date(server.expiry_date) - new Date()) / (1000 * 60 * 60 * 24)
                    );

                    logger.warn(`   - ${server.server_name} expires in ${daysRemaining} days`);

                    // Mark server for migration if less than 3 days remaining
                    if (daysRemaining <= 3) {
                        await db.query(`
              UPDATE vps_servers 
              SET status = 'expiring'
              WHERE id = $1
            `, [server.id]);
                    }
                }
            }
        } catch (error) {
            logger.error('Error checking expiring servers:', error);
        }
    }

    /**
     * Get health statistics for all servers
     */
    async getHealthStatistics() {
        try {
            const result = await db.query(`
        SELECT 
          COUNT(*) as total_servers,
          COUNT(*) FILTER (WHERE health_status = 'healthy') as healthy_servers,
          COUNT(*) FILTER (WHERE health_status = 'unhealthy') as unhealthy_servers,
          COUNT(*) FILTER (WHERE status = 'expiring') as expiring_servers,
          SUM(total_storage) as total_storage,
          SUM(used_storage) as used_storage
        FROM vps_servers
        WHERE status IN ('active', 'expiring')
      `);

            return result.rows[0];
        } catch (error) {
            logger.error('Error getting health statistics:', error);
            throw error;
        }
    }

    /**
     * Manually trigger health check for a specific server
     */
    async checkServer(serverId) {
        try {
            const result = await db.query(
                'SELECT * FROM vps_servers WHERE id = $1',
                [serverId]
            );

            if (result.rows.length === 0) {
                throw new Error('Server not found');
            }

            await this.checkServerHealth(result.rows[0]);
            return { success: true, message: 'Health check completed' };
        } catch (error) {
            logger.error('Error checking server:', error);
            throw error;
        }
    }
}

module.exports = new VPSHealthMonitor();
