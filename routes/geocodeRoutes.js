/**
 * Geocode Routes
 * Proxy route for reverse geocoding via OpenStreetMap Nominatim
 * Avoids CORS issues by making the request server-side
 */

import express from 'express';

const router = express.Router();

// GET /api/geocode/reverse?lat=...&lon=...
router.get('/reverse', async (req, res) => {
    try {
        const { lat, lon } = req.query;

        if (!lat || !lon) {
            return res.status(400).json({
                success: false,
                message: 'Missing lat or lon query parameters'
            });
        }

        const response = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}`,
            {
                headers: {
                    'User-Agent': 'TaskFlow/1.0 (task-management-app)',
                    'Accept': 'application/json'
                }
            }
        );

        if (!response.ok) {
            throw new Error(`Nominatim responded with status ${response.status}`);
        }

        const data = await response.json();
        res.json({
            success: true,
            display_name: data.display_name || 'Address not found',
            address: data.address || {}
        });
    } catch (error) {
        console.error('[Geocode] Reverse geocoding error:', error.message);
        res.json({
            success: true,
            display_name: 'Coordinate location stored',
            address: {}
        });
    }
});

export default router;
