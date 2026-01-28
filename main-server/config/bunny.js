const axios = require('axios');
const FormData = require('form-data');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const bunnyConfig = {
    storageZone: process.env.BUNNY_STORAGE_ZONE,
    storagePassword: process.env.BUNNY_STORAGE_PASSWORD,
    storageHostname: process.env.BUNNY_STORAGE_HOSTNAME || 'storage.bunnycdn.com',
    apiKey: process.env.BUNNY_CDN_API_KEY,
    pullZoneUrl: process.env.BUNNY_PULL_ZONE_URL,
};

/**
 * Upload file to Bunny CDN Storage
 * @param {string} localFilePath - Local file path
 * @param {string} remotePath - Remote path in storage zone
 */
async function uploadToBunny(localFilePath, remotePath) {
    try {
        const fileContent = fs.readFileSync(localFilePath);
        const url = `https://${bunnyConfig.storageHostname}/${bunnyConfig.storageZone}/${remotePath}`;

        const response = await axios.put(url, fileContent, {
            headers: {
                'AccessKey': bunnyConfig.storagePassword,
                'Content-Type': 'application/octet-stream',
            },
        });

        return {
            success: true,
            url: `${bunnyConfig.pullZoneUrl}/${remotePath}`,
            response: response.data,
        };
    } catch (error) {
        console.error('Bunny CDN upload error:', error.message);
        throw error;
    }
}

/**
 * Upload directory to Bunny CDN (for HLS segments)
 * @param {string} localDirPath - Local directory path
 * @param {string} remoteDirPath - Remote directory path
 */
async function uploadDirectoryToBunny(localDirPath, remoteDirPath) {
    try {
        const files = fs.readdirSync(localDirPath);
        const uploadPromises = [];

        for (const file of files) {
            const localPath = path.join(localDirPath, file);
            const remotePath = `${remoteDirPath}/${file}`;

            if (fs.statSync(localPath).isFile()) {
                uploadPromises.push(uploadToBunny(localPath, remotePath));
            }
        }

        await Promise.all(uploadPromises);
        return {
            success: true,
            filesUploaded: files.length,
            baseUrl: `${bunnyConfig.pullZoneUrl}/${remoteDirPath}`,
        };
    } catch (error) {
        console.error('Bunny CDN directory upload error:', error.message);
        throw error;
    }
}

/**
 * Delete file from Bunny CDN
 * @param {string} remotePath - Remote file path
 */
async function deleteFromBunny(remotePath) {
    try {
        const url = `https://${bunnyConfig.storageHostname}/${bunnyConfig.storageZone}/${remotePath}`;

        await axios.delete(url, {
            headers: {
                'AccessKey': bunnyConfig.storagePassword,
            },
        });

        return { success: true };
    } catch (error) {
        console.error('Bunny CDN delete error:', error.message);
        throw error;
    }
}

module.exports = {
    bunnyConfig,
    uploadToBunny,
    uploadDirectoryToBunny,
    deleteFromBunny,
};
