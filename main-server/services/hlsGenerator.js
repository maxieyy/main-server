const ffmpeg = require('fluent-ffmpeg');
const path = require('path');
const fs = require('fs');
const { promisify } = require('util');
const logger = require('../config/logger');

const mkdir = promisify(fs.mkdir);
const exists = promisify(fs.exists);

class HLSGenerator {
    /**
     * Generate HLS variants for a video file
     * @param {string} inputPath - Path to input video
     * @param {string} outputDir - Directory to output HLS files
     * @param {string} mediaId - Unique media file ID
     */
    async generateHLS(inputPath, outputDir, mediaId) {
        try {
            // Create output directory if it doesn't exist
            if (!await exists(outputDir)) {
                await mkdir(outputDir, { recursive: true });
            }

            // Quality configurations
            const qualities = [
                { name: '360p', resolution: '640x360', bitrate: '800k', audioBitrate: '96k' },
                { name: '480p', resolution: '854x480', bitrate: '1400k', audioBitrate: '128k' },
                { name: '720p', resolution: '1280x720', bitrate: '2800k', audioBitrate: '128k' },
                { name: '1080p', resolution: '1920x1080', bitrate: '5000k', audioBitrate: '192k' },
            ];

            const variants = [];

            // Generate HLS for each quality
            for (const quality of qualities) {
                const variantDir = path.join(outputDir, quality.name);
                await mkdir(variantDir, { recursive: true });

                const playlistPath = path.join(variantDir, 'playlist.m3u8');

                await this.transcodeToHLS(
                    inputPath,
                    variantDir,
                    quality.resolution,
                    quality.bitrate,
                    quality.audioBitrate
                );

                variants.push({
                    quality: quality.name,
                    resolution: quality.resolution,
                    bitrate: parseInt(quality.bitrate),
                    playlistUrl: playlistPath,
                    segmentPath: variantDir,
                });

                logger.info(`Generated ${quality.name} HLS variant`);
            }

            // Create master playlist
            const masterPlaylistPath = await this.createMasterPlaylist(outputDir, variants);

            return {
                masterPlaylist: masterPlaylistPath,
                variants,
            };
        } catch (error) {
            logger.error('Error generating HLS:', error);
            throw error;
        }
    }

    /**
     * Transcode video to HLS format
     */
    async transcodeToHLS(inputPath, outputDir, resolution, videoBitrate, audioBitrate) {
        return new Promise((resolve, reject) => {
            const outputPath = path.join(outputDir, 'playlist.m3u8');
            const segmentPattern = path.join(outputDir, 'segment_%03d.ts');

            ffmpeg(inputPath)
                .outputOptions([
                    '-c:v libx264',                    // Video codec
                    '-c:a aac',                        // Audio codec
                    `-b:v ${videoBitrate}`,            // Video bitrate
                    `-b:a ${audioBitrate}`,            // Audio bitrate
                    `-s ${resolution}`,                // Resolution
                    '-profile:v main',                 // H.264 profile
                    '-preset fast',                    // Encoding speed
                    '-sc_threshold 0',                 // Scene change threshold
                    '-g 48',                           // GOP size
                    '-keyint_min 48',                  // Minimum keyframe interval
                    '-hls_time 6',                     // Segment duration
                    '-hls_playlist_type vod',          // VOD playlist
                    '-hls_segment_filename', segmentPattern,
                    '-f hls',
                ])
                .output(outputPath)
                .on('start', (cmd) => {
                    logger.info(`FFmpeg command: ${cmd}`);
                })
                .on('progress', (progress) => {
                    if (progress.percent) {
                        logger.info(`Transcoding progress: ${progress.percent.toFixed(2)}%`);
                    }
                })
                .on('end', () => {
                    logger.info(`Transcoding completed: ${outputPath}`);
                    resolve(outputPath);
                })
                .on('error', (err) => {
                    logger.error(`Transcoding error: ${err.message}`);
                    reject(err);
                })
                .run();
        });
    }

    /**
     * Create master HLS playlist
     */
    async createMasterPlaylist(outputDir, variants) {
        const masterPlaylistPath = path.join(outputDir, 'master.m3u8');

        let content = '#EXTM3U\n#EXT-X-VERSION:3\n\n';

        const bandwidthMap = {
            '1920x1080': 5000000,
            '1280x720': 2800000,
            '854x480': 1400000,
            '640x360': 800000,
        };

        for (const variant of variants) {
            const bandwidth = bandwidthMap[variant.resolution] || 1000000;

            content += `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${variant.resolution}\n`;
            content += `${variant.quality}/playlist.m3u8\n\n`;
        }

        await promisify(fs.writeFile)(masterPlaylistPath, content);
        logger.info(`Created master playlist: ${masterPlaylistPath}`);

        return masterPlaylistPath;
    }

    /**
     * Generate HLS for audio file
     */
    async generateAudioHLS(inputPath, outputDir, mediaId) {
        try {
            if (!await exists(outputDir)) {
                await mkdir(outputDir, { recursive: true });
            }

            const playlistPath = path.join(outputDir, 'playlist.m3u8');
            const segmentPattern = path.join(outputDir, 'segment_%03d.ts');

            await new Promise((resolve, reject) => {
                ffmpeg(inputPath)
                    .outputOptions([
                        '-c:a aac',
                        '-b:a 192k',
                        '-hls_time 6',
                        '-hls_playlist_type vod',
                        '-hls_segment_filename', segmentPattern,
                        '-f hls',
                    ])
                    .output(playlistPath)
                    .on('end', resolve)
                    .on('error', reject)
                    .run();
            });

            logger.info(`Generated audio HLS: ${playlistPath}`);

            return {
                masterPlaylist: playlistPath,
                variants: [{
                    quality: 'audio',
                    bitrate: 192000,
                    playlistUrl: playlistPath,
                    segmentPath: outputDir,
                }],
            };
        } catch (error) {
            logger.error('Error generating audio HLS:', error);
            throw error;
        }
    }

    /**
     * Extract thumbnail from video
     */
    async extractThumbnail(inputPath, outputPath, timestamp = '00:00:01') {
        return new Promise((resolve, reject) => {
            ffmpeg(inputPath)
                .screenshots({
                    timestamps: [timestamp],
                    filename: path.basename(outputPath),
                    folder: path.dirname(outputPath),
                    size: '1280x720',
                })
                .on('end', () => {
                    logger.info(`Thumbnail extracted: ${outputPath}`);
                    resolve(outputPath);
                })
                .on('error', (err) => {
                    logger.error(`Thumbnail extraction error: ${err.message}`);
                    reject(err);
                });
        });
    }

    /**
     * Get video metadata
     */
    async getMediaInfo(inputPath) {
        return new Promise((resolve, reject) => {
            ffmpeg.ffprobe(inputPath, (err, metadata) => {
                if (err) {
                    reject(err);
                } else {
                    resolve(metadata);
                }
            });
        });
    }
}

module.exports = new HLSGenerator();
