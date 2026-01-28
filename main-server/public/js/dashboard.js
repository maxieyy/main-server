// Global state
let currentView = 'overview';
let selectedFile = null;
let servers = [];

// Initialize dashboard
document.addEventListener('DOMContentLoaded', function () {
    initializeNavigation();
    initializeUpload();
    checkAPIStatus();
    loadOverview();

    // Auto-refresh every 30 seconds
    setInterval(() => {
        if (currentView === 'overview') {
            loadOverview();
        }
    }, 30000);
});

// Navigation
function initializeNavigation() {
    const navItems = document.querySelectorAll('.nav-item');

    navItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();

            // Update active state
            navItems.forEach(nav => nav.classList.remove('active'));
            item.classList.add('active');

            // Switch view
            const viewName = item.dataset.view;
            switchView(viewName);
        });
    });
}

function switchView(viewName) {
    currentView = viewName;

    // Hide all views
    document.querySelectorAll('.view').forEach(view => {
        view.classList.remove('active');
    });

    // Show selected view
    const view = document.getElementById(`view-${viewName}`);
    if (view) {
        view.classList.add('active');
    }

    // Update page title
    const titles = {
        overview: 'Dashboard Overview',
        servers: 'VPS Servers',
        media: 'Media Library',
        migration: 'Data Migrations',
        upload: 'Upload Media'
    };

    document.getElementById('page-title').textContent = titles[viewName] || 'Dashboard';

    // Load data for view
    switch (viewName) {
        case 'overview':
            loadOverview();
            break;
        case 'servers':
            loadServers();
            break;
        case 'media':
            loadMedia();
            break;
        case 'migration':
            loadMigrations();
            break;
    }
}

// API Status Check
async function checkAPIStatus() {
    try {
        const response = await fetch('/api/status');
        const data = await response.json();

        if (data.success) {
            document.getElementById('api-status').className = 'status-indicator healthy';
            document.getElementById('api-status-text').textContent = 'API Healthy';
        } else {
            document.getElementById('api-status').className = 'status-indicator unhealthy';
            document.getElementById('api-status-text').textContent = 'API Error';
        }
    } catch (error) {
        document.getElementById('api-status').className = 'status-indicator unhealthy';
        document.getElementById('api-status-text').textContent = 'API Offline';
    }
}

// Load Overview
async function loadOverview() {
    try {
        const [serversRes, statsRes] = await Promise.all([
            fetch('/api/vps'),
            fetch('/api/vps/stats/overview')
        ]);

        const serversData = await serversRes.json();
        const statsData = await statsRes.json();

        if (serversData.success) {
            servers = serversData.data;
            updateOverviewStats(statsData.data || {});
            renderServersOverview(servers);
        }
    } catch (error) {
        console.error('Error loading overview:', error);
    }
}

function updateOverviewStats(stats) {
    document.getElementById('stat-total-servers').textContent = stats.total_servers || 0;
    document.getElementById('stat-healthy-servers').textContent = stats.healthy_servers || 0;
    document.getElementById('stat-total-storage').textContent = formatStorage(stats.total_storage || 0);
    document.getElementById('stat-used-storage').textContent = formatStorage(stats.used_storage || 0);
}

function renderServersOverview(servers) {
    const container = document.getElementById('servers-overview');

    if (!servers || servers.length === 0) {
        container.innerHTML = '<p style="color: var(--text-secondary);">No VPS servers configured. Add your first server to get started.</p>';
        return;
    }

    container.innerHTML = servers.map(server => createServerCard(server)).join('');
}

// Load Servers
async function loadServers() {
    try {
        const response = await fetch('/api/vps');
        const data = await response.json();

        if (data.success) {
            servers = data.data;
            renderServersList(servers);
            populateServerSelects();
        }
    } catch (error) {
        console.error('Error loading servers:', error);
        showNotification('Failed to load servers', 'error');
    }
}

function renderServersList(servers) {
    const container = document.getElementById('servers-list');

    if (!servers || servers.length === 0) {
        container.innerHTML = '<p style="color: var(--text-secondary);">No VPS servers configured.</p>';
        return;
    }

    container.innerHTML = servers.map(server => createServerCard(server, true)).join('');
}

function createServerCard(server, showActions = false) {
    const usagePercent = server.usage_percentage || 0;
    const healthStatus = server.health_status || 'unknown';
    const expiryDate = new Date(server.expiry_date);
    const daysUntilExpiry = Math.ceil((expiryDate - new Date()) / (1000 * 60 * 60 * 24));

    let statusBadge = 'healthy';
    if (healthStatus === 'unhealthy') statusBadge = 'unhealthy';
    else if (daysUntilExpiry <= 7) statusBadge = 'expiring';

    return `
        <div class="server-card">
            <div class="server-header">
                <div>
                    <div class="server-name">${server.server_name}</div>
                    <div class="server-ip">${server.ip_address}</div>
                </div>
                <span class="server-badge ${statusBadge}">${statusBadge}</span>
            </div>
            <div class="server-storage">
                <div class="storage-label">
                    ${formatStorage(server.used_storage)} / ${formatStorage(server.total_storage)} 
                    (${usagePercent}%)
                </div>
                <div class="storage-bar">
                    <div class="storage-fill" style="width: ${Math.min(usagePercent, 100)}%"></div>
                </div>
            </div>
            <div class="server-info">
                <div class="info-item">
                    <div class="info-label">Subdomain</div>
                    <div class="info-value">${server.subdomain || 'N/A'}</div>
                </div>
                <div class="info-item">
                    <div class="info-label">Expires</div>
                    <div class="info-value">${daysUntilExpiry} days</div>
                </div>
            </div>
        </div>
    `;
}

// Load Media
async function loadMedia() {
    try {
        const response = await fetch('/api/media?limit=100');
        const data = await response.json();

        if (data.success) {
            renderMediaList(data.data);
        }
    } catch (error) {
        console.error('Error loading media:', error);
    }
}

function renderMediaList(mediaFiles) {
    const container = document.getElementById('media-list');

    if (!mediaFiles || mediaFiles.length === 0) {
        container.innerHTML = '<p style="color: var(--text-secondary);">No media files yet. Upload your first file to get started.</p>';
        return;
    }

    container.innerHTML = mediaFiles.map(media => createMediaCard(media)).join('');
}

function createMediaCard(media) {
    const typeIcons = {
        video: '🎬',
        audio: '🎵',
        document: '📄'
    };

    const statusColors = {
        ready: 'var(--success)',
        processing: 'var(--secondary)',
        failed: 'var(--danger)',
        pending: 'var(--warning)'
    };

    return `
        <div class="media-card">
            <div class="media-thumbnail">
                ${media.thumbnail_url ?
            `<img src="${media.thumbnail_url}" alt="${media.title}" style="width:100%;height:100%;object-fit:cover;">` :
            typeIcons[media.file_type] || '📁'
        }
            </div>
            <div class="media-body">
                <div class="media-title">${media.title || media.original_filename}</div>
                <div class="media-meta">
                    <span>${media.file_type.toUpperCase()}</span>
                    ${media.duration ? `<span>${formatDuration(media.duration)}</span>` : ''}
                    <span>${formatStorage(media.file_size)}</span>
                </div>
                <div class="media-description">${media.description || 'No description'}</div>
                <div style="margin-top: 0.75rem; font-size: 0.75rem; color: ${statusColors[media.status]};">
                    ${media.status.toUpperCase()}
                </div>
            </div>
        </div>
    `;
}

// Search Media
async function searchMedia() {
    const query = document.getElementById('media-search').value;

    if (!query.trim()) {
        loadMedia();
        return;
    }

    try {
        const response = await fetch(`/api/media/search/query?q=${encodeURIComponent(query)}`);
        const data = await response.json();

        if (data.success) {
            renderMediaList(data.data);
        }
    } catch (error) {
        console.error('Error searching media:', error);
    }
}

// Filter Media
async function filterMedia() {
    const type = document.getElementById('media-filter-type').value;

    try {
        const url = type ? `/api/media?type=${type}&limit=100` : '/api/media?limit=100';
        const response = await fetch(url);
        const data = await response.json();

        if (data.success) {
            renderMediaList(data.data);
        }
    } catch (error) {
        console.error('Error filtering media:', error);
    }
}

// Load Migrations
async function loadMigrations() {
    try {
        const response = await fetch('/api/migration');
        const data = await response.json();

        if (data.success) {
            renderMigrationsList(data.data);
        }
    } catch (error) {
        console.error('Error loading migrations:', error);
    }
}

function renderMigrationsList(migrations) {
    const container = document.getElementById('migration-list');

    if (!migrations || migrations.length === 0) {
        container.innerHTML = '<p style="color: var(--text-secondary);">No migration jobs yet.</p>';
        return;
    }

    container.innerHTML = migrations.map(migration => `
        <div class="migration-item">
            <div class="migration-header">
                <div class="migration-route">
                    ${migration.source_name || 'Unknown'} → ${migration.target_name || 'Unknown'}
                </div>
                <span class="migration-status ${migration.status}">${migration.status}</span>
            </div>
            <div class="server-storage">
                <div class="storage-label">
                    ${migration.migrated_files} / ${migration.total_files} files 
                    (${migration.progress_percentage || 0}%)
                </div>
                <div class="storage-bar">
                    <div class="storage-fill" style="width: ${migration.progress_percentage || 0}%"></div>
                </div>
            </div>
            <div style="margin-top: 1rem; font-size: 0.875rem; color: var(--text-secondary);">
                Started: ${new Date(migration.started_at || migration.created_at).toLocaleString()}
            </div>
        </div>
    `).join('');
}

// Upload functionality
function initializeUpload() {
    const fileInput = document.getElementById('file-input');
    const uploadBox = document.getElementById('upload-box');

    // Drag and drop
    uploadBox.addEventListener('dragover', (e) => {
        e.preventDefault();
        uploadBox.style.borderColor = 'var(--primary)';
    });

    uploadBox.addEventListener('dragleave', () => {
        uploadBox.style.borderColor = 'var(--border-color)';
    });

    uploadBox.addEventListener('drop', (e) => {
        e.preventDefault();
        uploadBox.style.borderColor = 'var(--border-color)';

        const files = e.dataTransfer.files;
        if (files.length > 0) {
            handleFileSelect(files[0]);
        }
    });

    // File input change
    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            handleFileSelect(e.target.files[0]);
        }
    });
}

function handleFileSelect(file) {
    selectedFile = file;

    document.getElementById('upload-box').style.display = 'none';
    document.getElementById('upload-form').style.display = 'block';
    document.getElementById('upload-title').value = file.name;
}

function cancelUpload() {
    selectedFile = null;
    document.getElementById('upload-box').style.display = 'block';
    document.getElementById('upload-form').style.display = 'none';
    document.getElementById('file-input').value = '';
}

async function uploadFile() {
    if (!selectedFile) {
        showNotification('Please select a file', 'error');
        return;
    }

    const title = document.getElementById('upload-title').value;
    const description = document.getElementById('upload-description').value;
    const tags = document.getElementById('upload-tags').value;

    const formData = new FormData();
    formData.append('file', selectedFile);
    formData.append('title', title);
    formData.append('description', description);
    formData.append('tags', tags);

    const progressDiv = document.getElementById('upload-progress');
    const progressFill = document.getElementById('progress-fill');
    const progressText = document.getElementById('progress-text');

    progressDiv.style.display = 'block';

    try {
        const xhr = new XMLHttpRequest();

        xhr.upload.addEventListener('progress', (e) => {
            if (e.lengthComputable) {
                const percent = (e.loaded / e.total) * 100;
                progressFill.style.width = percent + '%';
                progressText.textContent = Math.round(percent) + '%';
            }
        });

        xhr.addEventListener('load', () => {
            if (xhr.status === 201) {
                showNotification('File uploaded successfully!', 'success');
                cancelUpload();
                progressDiv.style.display = 'none';
            } else {
                showNotification('Upload failed', 'error');
            }
        });

        xhr.addEventListener('error', () => {
            showNotification('Upload error', 'error');
            progressDiv.style.display = 'none';
        });

        xhr.open('POST', '/api/media/upload');
        xhr.send(formData);
    } catch (error) {
        console.error('Upload error:', error);
        showNotification('Upload failed', 'error');
        progressDiv.style.display = 'none';
    }
}

// Modal functions
function showAddServerModal() {
    document.getElementById('modal-add-server').classList.add('active');

    // Set default expiry date to 30 days from now
    const date = new Date();
    date.setDate(date.getDate() + 30);
    const dateStr = date.toISOString().split('T')[0];
    document.getElementById('new-server-expiry').value = dateStr;
}

function showMigrationModal() {
    populateServerSelects();
    document.getElementById('modal-migration').classList.add('active');
}

function closeModal(modalId) {
    document.getElementById(modalId).classList.remove('active');
}

function populateServerSelects() {
    const sourceSelect = document.getElementById('migration-source');
    const targetSelect = document.getElementById('migration-target');

    if (!sourceSelect || !targetSelect) return;

    const options = servers.map(s =>
        `<option value="${s.id}">${s.server_name} (${s.ip_address})</option>`
    ).join('');

    sourceSelect.innerHTML = '<option value="">Select source server</option>' + options;
    targetSelect.innerHTML = '<option value="">Select target server</option>' + options;
}

async function addServer() {
    const serverData = {
        server_name: document.getElementById('new-server-name').value,
        ip_address: document.getElementById('new-server-ip').value,
        subdomain: document.getElementById('new-server-subdomain').value,
        total_storage: parseInt(document.getElementById('new-server-storage').value) * 1073741824, // GB to bytes
        expiry_date: document.getElementById('new-server-expiry').value,
        api_endpoint: `https://${document.getElementById('new-server-subdomain').value}`,
    };

    try {
        const response = await fetch('/api/vps', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(serverData)
        });

        const data = await response.json();

        if (data.success) {
            showNotification('Server added successfully!', 'success');
            closeModal('modal-add-server');
            loadServers();
        } else {
            showNotification(data.error || 'Failed to add server', 'error');
        }
    } catch (error) {
        console.error('Error adding server:', error);
        showNotification('Failed to add server', 'error');
    }
}

async function startMigration() {
    const sourceId = document.getElementById('migration-source').value;
    const targetId = document.getElementById('migration-target').value;

    if (!sourceId || !targetId) {
        showNotification('Please select both source and target servers', 'error');
        return;
    }

    try {
        const response = await fetch('/api/migration/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                source_server_id: sourceId,
                target_server_id: targetId
            })
        });

        const data = await response.json();

        if (data.success) {
            showNotification('Migration started successfully!', 'success');
            closeModal('modal-migration');
            switchView('migration');
        } else {
            showNotification(data.error || 'Failed to start migration', 'error');
        }
    } catch (error) {
        console.error('Error starting migration:', error);
        showNotification('Failed to start migration', 'error');
    }
}

// Utility functions
function formatStorage(bytes) {
    if (!bytes || bytes === 0) return '0 B';
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return Math.round(bytes / Math.pow(1024, i) * 100) / 100 + ' ' + sizes[i];
}

function formatDuration(seconds) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;

    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
}

function showNotification(message, type = 'info') {
    // Create notification element
    const notification = document.createElement('div');
    notification.style.cssText = `
        position: fixed;
        top: 2rem;
        right: 2rem;
        padding: 1rem 1.5rem;
        background: ${type === 'success' ? 'var(--success)' : type === 'error' ? 'var(--danger)' : 'var(--primary)'};
        color: white;
        border-radius: 8px;
        box-shadow: var(--shadow);
        z-index: 10000;
        animation: slideIn 0.3s ease;
    `;
    notification.textContent = message;

    document.body.appendChild(notification);

    setTimeout(() => {
        notification.style.animation = 'slideOut 0.3s ease';
        setTimeout(() => notification.remove(), 300);
    }, 3000);
}

function refreshData() {
    checkAPIStatus();
    switch (currentView) {
        case 'overview':
            loadOverview();
            break;
        case 'servers':
            loadServers();
            break;
        case 'media':
            loadMedia();
            break;
        case 'migration':
            loadMigrations();
            break;
    }
    showNotification('Data refreshed', 'info');
}
