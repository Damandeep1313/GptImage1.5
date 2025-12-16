const express = require('express');
const axios = require('axios');
const cloudinary = require('cloudinary').v2;
const FormData = require('form-data');
require('dotenv').config();

const app = express();
app.use(express.json({ limit: '50mb' }));

cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
});

// --- HELPERS ---
const normalizeDriveUrl = (url) => {
    if (url.includes("drive.google.com")) {
        const fileId = url.match(/\d[a-zA-Z0-9_-]{25,}/);
        if (fileId) return `https://drive.google.com/uc?export=download&id=${fileId[0]}`;
    }
    return url;
};

const fetchImageAsBuffer = async (image_url) => {
    const url = normalizeDriveUrl(image_url);
    const response = await axios.get(url, { responseType: 'arraybuffer' });
    let mimeType = (response.headers['content-type'] || "").toLowerCase();
    
    // MIME FIX: OpenAI Edits MUST have image/png or image/jpeg
    if (!mimeType.startsWith("image/")) {
        mimeType = "image/png"; 
    }
    return { buffer: Buffer.from(response.data), mimeType };
};

const uploadToCloudinary = async (buffer) => {
    return new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream({ folder: "agent_results" }, (err, res) => {
            if (err) reject(err);
            else resolve(res.secure_url);
        });
        stream.end(buffer);
    });
};

const getAuthKey = (req, res, next) => {
    const key = req.headers['x-api-key'];
    if (!key) return res.status(401).json({ error: "Missing x-api-key header" });
    req.apiKey = key;
    next();
};

// --- ROUTES ---

// 1. GENERATE
app.post('/generate', getAuthKey, async (req, res) => {
    try {
        const response = await axios.post('https://api.openai.com/v1/images/generations', {
            model: "gpt-image-1", // FIX: Use stable ID
            prompt: req.body.prompt,
            ...req.body
        }, { headers: { 'Authorization': `Bearer ${req.apiKey}` }});

        const b64 = response.data.data[0].b64_json;
        const url = await uploadToCloudinary(Buffer.from(b64, 'base64'));
        res.json({ success: true, url });
    } catch (err) {
        res.status(err.response?.status || 500).json(err.response?.data || err.message);
    }
});

// 2. EDIT
app.post('/edit', getAuthKey, async (req, res) => {
    try {
        const { prompt, image_url } = req.body;
        const imgData = await fetchImageAsBuffer(image_url);

        const form = new FormData();
        form.append('model', 'gpt-image-1'); // FIX: Use stable ID
        form.append('prompt', prompt);
        form.append('image', imgData.buffer, {
            filename: 'image.png',
            contentType: imgData.mimeType 
        });

        const response = await axios.post('https://api.openai.com/v1/images/edits', form, {
            headers: { ...form.getHeaders(), 'Authorization': `Bearer ${req.apiKey}` }
        });

        const b64 = response.data.data[0].b64_json;
        const url = await uploadToCloudinary(Buffer.from(b64, 'base64'));
        res.json({ success: true, url });
    } catch (err) {
        res.status(err.response?.status || 500).json(err.response?.data || err.message);
    }
});

app.listen(3000, () => console.log(`🚀 Agent live with gpt-image-1 stable ID`));