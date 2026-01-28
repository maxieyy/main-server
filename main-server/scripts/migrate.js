const db = require('../config/database');
const logger = require('../config/logger');

async function migrate() {
    try {
        logger.info('Starting database migration...');

        // Create VPS Servers table
        await db.query(`
      CREATE TABLE IF NOT EXISTS vps_servers (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        server_name VARCHAR(255) NOT NULL,
        ip_address VARCHAR(45) NOT NULL UNIQUE,
        subdomain VARCHAR(255) NOT NULL UNIQUE,
        total_storage BIGINT NOT NULL DEFAULT 42949672960,
        used_storage BIGINT DEFAULT 0,
        status VARCHAR(50) DEFAULT 'active',
        health_status VARCHAR(50) DEFAULT 'healthy',
        expiry_date TIMESTAMP NOT NULL,
        created_at TIMESTAMP DEFAULT NOW(),
        last_health_check TIMESTAMP,
        api_endpoint VARCHAR(255) NOT NULL,
        ssl_enabled BOOLEAN DEFAULT false
      );
    `);
        logger.info('✓ Created vps_servers table');

        // Create Media Files table
        await db.query(`
      CREATE TABLE IF NOT EXISTS media_files (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        filename VARCHAR(255) NOT NULL,
        original_filename VARCHAR(255) NOT NULL,
        file_type VARCHAR(50) NOT NULL,
        file_size BIGINT NOT NULL,
        mime_type VARCHAR(100),
        title VARCHAR(500),
        description TEXT,
        duration INTEGER,
        vps_server_id UUID REFERENCES vps_servers(id) ON DELETE SET NULL,
        storage_path TEXT NOT NULL,
        hls_master_playlist TEXT,
        bunny_cdn_url TEXT,
        thumbnail_url TEXT,
        status VARCHAR(50) DEFAULT 'processing',
        upload_date TIMESTAMP DEFAULT NOW(),
        metadata JSONB,
        tags TEXT[]
      );
    `);
        logger.info('✓ Created media_files table');

        // Create HLS Variants table
        await db.query(`
      CREATE TABLE IF NOT EXISTS hls_variants (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        media_file_id UUID REFERENCES media_files(id) ON DELETE CASCADE,
        quality VARCHAR(50) NOT NULL,
        resolution VARCHAR(20) NOT NULL,
        bitrate INTEGER NOT NULL,
        playlist_url TEXT NOT NULL,
        segment_path TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);
        logger.info('✓ Created hls_variants table');

        // Create File Replicas table
        await db.query(`
      CREATE TABLE IF NOT EXISTS file_replicas (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        media_file_id UUID REFERENCES media_files(id) ON DELETE CASCADE,
        vps_server_id UUID REFERENCES vps_servers(id) ON DELETE CASCADE,
        storage_path TEXT NOT NULL,
        is_primary BOOLEAN DEFAULT false,
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);
        logger.info('✓ Created file_replicas table');

        // Create Migration Jobs table
        await db.query(`
      CREATE TABLE IF NOT EXISTS migration_jobs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        source_server_id UUID REFERENCES vps_servers(id),
        target_server_id UUID REFERENCES vps_servers(id),
        status VARCHAR(50) DEFAULT 'pending',
        total_files INTEGER DEFAULT 0,
        migrated_files INTEGER DEFAULT 0,
        started_at TIMESTAMP,
        completed_at TIMESTAMP,
        error_message TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);
        logger.info('✓ Created migration_jobs table');

        // Create Users table for authentication
        await db.query(`
      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        username VARCHAR(255) NOT NULL UNIQUE,
        email VARCHAR(255) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        role VARCHAR(50) DEFAULT 'admin',
        created_at TIMESTAMP DEFAULT NOW(),
        last_login TIMESTAMP
      );
    `);
        logger.info('✓ Created users table');

        // Create indexes for better performance
        await db.query(`
      CREATE INDEX IF NOT EXISTS idx_media_files_type ON media_files(file_type);
      CREATE INDEX IF NOT EXISTS idx_media_files_status ON media_files(status);
      CREATE INDEX IF NOT EXISTS idx_media_files_vps ON media_files(vps_server_id);
      CREATE INDEX IF NOT EXISTS idx_vps_status ON vps_servers(status);
      CREATE INDEX IF NOT EXISTS idx_file_replicas_media ON file_replicas(media_file_id);
      CREATE INDEX IF NOT EXISTS idx_migration_status ON migration_jobs(status);
    `);
        logger.info('✓ Created indexes');

        logger.info('✅ Database migration completed successfully!');
        process.exit(0);
    } catch (error) {
        logger.error('❌ Migration failed:', error);
        process.exit(1);
    }
}

migrate();
