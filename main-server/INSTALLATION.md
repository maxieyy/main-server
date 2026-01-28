# Main Server - Installation Guide

## Overview

This is the main API server that runs on your primary VPS (156.251.65.245). It handles:
- Media file uploads and processing
- HLS transcoding with FFmpeg
- Database management (PostgreSQL)
- Job queue (Redis + Bull)
- VPS server health monitoring
- Admin dashboard hosting
- API endpoints for all operations

## Server Specifications

- **VPS**: 156.251.65.245
- **Subdomain**: server1.devmaxwell.site
- **RAM**: 1GB minimum
- **Storage**: 40GB SSD
- **OS**: Debian/Ubuntu Linux

## Prerequisites

Before starting, ensure you have:
- Root SSH access to your VPS
- Domain configured: server1.devmaxwell.site pointing to 156.251.65.245
- Bunny CDN account (optional, can be configured later)

## Step-by-Step Installation

### Step 1: Access Your VPS

```bash
ssh root@156.251.65.245
```

### Step 2: Update System

```bash
apt update && apt upgrade -y
```

### Step 3: Install Node.js 20

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs
```

Verify installation:
```bash
node --version  # Should show v20.x.x
npm --version
```

### Step 4: Install PostgreSQL

```bash
apt install -y postgresql postgresql-contrib
```

Create database and user:
```bash
sudo -u postgres psql

-- Inside PostgreSQL prompt:
CREATE DATABASE media_storage;
CREATE USER mediauser WITH ENCRYPTED PASSWORD 'your_secure_password_here';
GRANT ALL PRIVILEGES ON DATABASE media_storage TO mediauser;
\q
```

### Step 5: Install Redis

```bash
apt install -y redis-server
systemctl enable redis-server
systemctl start redis-server
```

Verify Redis is running:
```bash
redis-cli ping  # Should return PONG
```

### Step 6: Install FFmpeg

```bash
apt install -y ffmpeg
```

Verify installation:
```bash
ffmpeg -version
```

### Step 7: Install PM2 (Process Manager)

```bash
npm install -g pm2
```

### Step 8: Install Nginx (Web Server)

```bash
apt install -y nginx
systemctl enable nginx
systemctl start nginx
```

### Step 9: Upload Application Files

On your **local machine**, upload the main-server folder:

```bash
scp -r main-server root@156.251.65.245:/root/
```

### Step 10: Configure Application

SSH back into your VPS and navigate to the folder:
```bash
cd /root/main-server
```

Install dependencies:
```bash
npm install
```

Create environment file:
```bash
cp .env.example .env
nano .env
```

**Edit the following variables:**

```bash
# Database Configuration
DB_HOST=localhost
DB_PASSWORD=your_secure_password_here  # Match PostgreSQL password

# JWT Secret (generate a random string)
JWT_SECRET=your_super_secret_random_string_here

# Bunny CDN (get these from Bunny.net dashboard)
BUNNY_STORAGE_ZONE=your-storage-zone-name
BUNNY_STORAGE_PASSWORD=your-ftp-password
BUNNY_CDN_API_KEY=your-api-key
BUNNY_PULL_ZONE_URL=https://your-pull-zone.b-cdn.net
```

Save and exit (Ctrl+X, then Y, then Enter)

### Step 11: Create Storage Directories

```bash
mkdir -p /var/media-storage/hls
mkdir -p /var/media-storage/uploads
mkdir -p /tmp/uploads
chmod -R 755 /var/media-storage
chmod -R 755 /tmp/uploads
```

### Step 12: Run Database Migrations

```bash
npm run migrate
```

You should see:
```
✓ Created vps_servers table
✓ Created media_files table
✓ Created hls_variants table
✓ Created file_replicas table
✓ Created migration_jobs table
✓ Created users table
✓ Created indexes
✅ Database migration completed successfully!
```

### Step 13: Configure Nginx

```bash
nano /etc/nginx/sites-available/media-storage
```

Paste this configuration:

```nginx
server {
    listen 80;
    server_name server1.devmaxwell.site;

    client_max_body_size 2G;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        
        proxy_connect_timeout 600s;
        proxy_send_timeout 600s;
        proxy_read_timeout 600s;
    }
}
```

Enable the site:
```bash
ln -s /etc/nginx/sites-available/media-storage /etc/nginx/sites-enabled/
rm /etc/nginx/sites-enabled/default  # Remove default site
nginx -t  # Test configuration
systemctl reload nginx
```

### Step 14: Start the Application

```bash
pm2 start server.js --name media-storage
pm2 save
pm2 startup  # Follow the command it provides
```

### Step 15: Install SSL Certificate

```bash
apt install -y certbot python3-certbot-nginx
certbot --nginx -d server1.devmaxwell.site
```

Follow the prompts:
- Enter your email
- Agree to terms
- Choose to redirect HTTP to HTTPS (option 2)

### Step 16: Verify Installation

Open your browser and go to:
```
https://server1.devmaxwell.site
```

You should see the **Media Storage Dashboard**!

Check API status:
```
https://server1.devmaxwell.site/api/status
```

## Post-Installation

### Add Your First Storage Server

1. Open the dashboard
2. Click "VPS Servers" in the sidebar
3. Click "Add New Server"
4. Enter details of your storage VPS

### Configure Bunny CDN

If you haven't already:

1. Go to https://dash.bunny.net
2. Create a **Storage Zone**
3. Create a **Pull Zone** linked to your Storage Zone
4. Note the FTP hostname, password, and API key
5. Update `.env` with these values
6. Restart: `pm2 restart media-storage`

## Useful Commands

### View Logs
```bash
pm2 logs media-storage
```

### Restart Application
```bash
pm2 restart media-storage
```

### Stop Application
```bash
pm2 stop media-storage
```

### Check Status
```bash
pm2 status
```

### Monitor Resources
```bash
pm2 monit
```

### Database Access
```bash
sudo -u postgres psql -d media_storage
```

### Check Redis
```bash
redis-cli
> PING
> KEYS *
> exit
```

## Troubleshooting

### Application Won't Start

Check logs:
```bash
pm2 logs media-storage --lines 100
```

Common issues:
- Database connection: Check DB_PASSWORD in .env
- Redis not running: `systemctl status redis-server`
- Port 3000 in use: `lsof -i :3000`

### Database Connection Error

Test PostgreSQL:
```bash
sudo -u postgres psql -d media_storage -c "SELECT NOW();"
```

Reset password if needed:
```bash
sudo -u postgres psql
ALTER USER mediauser WITH PASSWORD 'new_password';
```

### Nginx Error

Check Nginx status:
```bash
systemctl status nginx
nginx -t
```

View Nginx logs:
```bash
tail -f /var/log/nginx/error.log
```

### Upload Fails

Check storage permissions:
```bash
ls -la /var/media-storage
chmod -R 755 /var/media-storage
```

Check disk space:
```bash
df -h
```

### FFmpeg Not Working

Verify FFmpeg:
```bash
which ffmpeg
ffmpeg -version
```

Reinstall if needed:
```bash
apt install --reinstall ffmpeg
```

## Security Checklist

- [ ] Changed default PostgreSQL password
- [ ] Set strong JWT_SECRET
- [ ] Configured firewall (UFW)
- [ ] SSL certificate installed
- [ ] Regular backups configured
- [ ] Updated all packages

### Configure Firewall

```bash
ufw allow 22/tcp    # SSH
ufw allow 80/tcp    # HTTP
ufw allow 443/tcp   # HTTPS
ufw enable
ufw status
```

## Backup

### Database Backup

```bash
# Create backup
sudo -u postgres pg_dump media_storage > backup_$(date +%Y%m%d).sql

# Restore backup
sudo -u postgres psql media_storage < backup_20260129.sql
```

### Application Backup

```bash
tar -czf main-server-backup.tar.gz /root/main-server
```

##Support

For issues, check:
1. Application logs: `pm2 logs media-storage`
2. Nginx logs: `/var/log/nginx/error.log`
3. System logs: `journalctl -xe`

## Next Steps

After installation:
1. ✅ Main server is running
2. → Install storage servers on worker VPS
3. → Add storage servers via dashboard
4. → Upload test video to verify HLS transcoding
5. → Configure automatic backups
