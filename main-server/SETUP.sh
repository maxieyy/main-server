#!/bin/bash

# Automated setup script for Main Server
# This script automates the main server installation

set -e

echo "🚀 Starting Main Server Setup..."
echo ""

# Check if running as root
if [ "$EUID" -ne 0 ]; then
    echo "❌ Please run as root (use: sudo bash SETUP.sh)"
    exit 1
fi

# Get configuration
read -p "Enter subdomain (e.g., server1.devmaxwell.site): " SUBDOMAIN
read -p "Enter PostgreSQL password: " -s DB_PASSWORD
echo ""
read -p "Enter JWT secret (random string): " JWT_SECRET

echo ""
echo "Setting up main server for: $SUBDOMAIN"
echo ""
read -p "Continue? (y/n) " -n 1 -r
echo
if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    exit 1
fi

# Update system
echo "📦 Updating system packages..."
apt update && apt upgrade -y

# Install Node.js
if ! command -v node &> /dev/null; then
    echo "📥 Installing Node.js 20..."
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
    apt install -y nodejs
else
    echo "✓ Node.js already installed: $(node --version)"
fi

# Install PostgreSQL
if ! command -v psql &> /dev/null; then
    echo "📥 Installing PostgreSQL..."
    apt install -y postgresql postgresql-contrib
    
    # Create database
    sudo -u postgres psql -c "CREATE DATABASE media_storage;" 2>/dev/null || echo "Database already exists"
    sudo -u postgres psql -c "CREATE USER mediauser WITH ENCRYPTED PASSWORD '$DB_PASSWORD';" 2>/dev/null || echo "User already exists"
    sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE media_storage TO mediauser;"
else
    echo "✓ PostgreSQL already installed"
fi

# Install Redis
if ! command -v redis-cli &> /dev/null; then
    echo "📥 Installing Redis..."
    apt install -y redis-server
    systemctl enable redis-server
    systemctl start redis-server
else
    echo "✓ Redis already installed"
fi

# Install FFmpeg
if ! command -v ffmpeg &> /dev/null; then
    echo "📥 Installing FFmpeg..."
    apt install -y ffmpeg
else
    echo "✓ FFmpeg already installed"
fi

# Install PM2
if ! command -v pm2 &> /dev/null; then
    echo "📥 Installing PM2..."
    npm install -g pm2
else
    echo "✓ PM2 already installed"
fi

# Install Nginx
if ! command -v nginx &> /dev/null; then
    echo "📥 Installing Nginx..."
    apt install -y nginx
    systemctl enable nginx
else
    echo "✓ Nginx already installed"
fi

# Create storage directories
echo "📁 Creating storage directories..."
mkdir -p /var/media-storage/hls
mkdir -p /var/media-storage/uploads
mkdir -p /tmp/uploads
chmod -R 755 /var/media-storage
chmod -R 755 /tmp/uploads

# Install dependencies
echo "📦 Installing application dependencies..."
npm install

# Create .env file
echo "⚙️  Creating configuration file..."
cat > .env <<EOF
# Server Configuration
PORT=3000
NODE_ENV=production
API_BASE_URL=https://$SUBDOMAIN

# Database Configuration
DB_HOST=localhost
DB_PORT=5432
DB_NAME=media_storage
DB_USER=mediauser
DB_PASSWORD=$DB_PASSWORD

# Redis Configuration
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=

# JWT Authentication
JWT_SECRET=$JWT_SECRET
JWT_EXPIRES_IN=7d

# Bunny CDN Configuration (update these later)
BUNNY_STORAGE_ZONE=your-storage-zone-name
BUNNY_STORAGE_PASSWORD=your-storage-password
BUNNY_STORAGE_HOSTNAME=storage.bunnycdn.com
BUNNY_CDN_API_KEY=your-api-key
BUNNY_PULL_ZONE_URL=https://your-pull-zone.b-cdn.net

# Storage Configuration
STORAGE_BASE_PATH=/var/media-storage
MAX_UPLOAD_SIZE=2147483648
TEMP_UPLOAD_PATH=/tmp/uploads

# HLS Configuration
HLS_SEGMENT_DURATION=6
HLS_QUALITIES=360p,480p,720p,1080p

# Server Health Check
HEALTH_CHECK_INTERVAL=300000
EXPIRY_WARNING_DAYS=7

# Main VPS IP
MAIN_VPS_IP=$(hostname -I | awk '{print $1}')
EOF

# Run database migrations
echo "🗄️  Running database migrations..."
npm run migrate

# Configure Nginx
echo "⚙️  Configuring Nginx..."
cat > /etc/nginx/sites-available/media-storage <<EOF
server {
    listen 80;
    server_name $SUBDOMAIN;

    client_max_body_size 2G;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_cache_bypass \$http_upgrade;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        
        proxy_connect_timeout 600s;
        proxy_send_timeout 600s;
        proxy_read_timeout 600s;
    }
}
EOF

ln -sf /etc/nginx/sites-available/media-storage /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

# Start application
echo "🚀 Starting application..."
pm2 delete media-storage 2>/dev/null || true
pm2 start server.js --name media-storage
pm2 save
pm2 startup

echo ""
echo "✅ Main server setup complete!"
echo ""
echo "⚠️  IMPORTANT NEXT STEPS:"
echo ""
echo "1. Install SSL certificate:"
echo "   apt install -y certbot python3-certbot-nginx"
echo "   certbot --nginx -d $SUBDOMAIN"
echo ""
echo "2. Configure Bunny CDN:"
echo "   - Go to https://dash.bunny.net"
echo "   - Create Storage Zone and Pull Zone"
echo "   - Update .env with Bunny credentials"
echo "   - Run: pm2 restart media-storage"
echo ""
echo "3. Access dashboard:"
echo "   https://$SUBDOMAIN (after SSL)"
echo ""
echo "4. Configure firewall:"
echo "   ufw allow 22/tcp"
echo "   ufw allow 80/tcp"
echo "   ufw allow 443/tcp"
echo "   ufw enable"
echo ""
echo "Useful commands:"
echo "  pm2 logs media-storage    # View logs"
echo "  pm2 restart media-storage # Restart"
echo "  pm2 status               # Check status"
echo ""
