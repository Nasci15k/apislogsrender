const express = require('express');
const cors = require('cors');
const axios = require('axios');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '.')));

// Function to fetch from PatronHost API (API 1.0)
async function fetchFromPatronHost(query) {
  const apiUrl = `https://patronhost.online/logs/api_sse.php?url=${encodeURIComponent(query)}`;

  try {
    console.log('Fetching from API 1:', apiUrl);
    const response = await axios.get(apiUrl, {
      timeout: 10000, // 10 second timeout
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    });

    const text = response.data;
    console.log('API 1 Raw response length:', text.length);

    const results = [];

    const lines = text.split('\n');
    console.log('API 1 Lines found:', lines.length);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.startsWith('data: ')) {
        try {
          const jsonData = JSON.parse(line.substring(6));
          results.push({
            url: jsonData.url,
            user: jsonData.user,
            pass: jsonData.pass,
            source: 'api1',
          });
        } catch (e) {
          console.log('API 1 JSON parse error for line:', line);
          // Skip invalid JSON
        }
      }
    }

    console.log('API 1 Final results:', results.length);
    return results;
  } catch (error) {
    console.error('Error in API 1.0:', error.message);
    return [];
  }
}

// Function to fetch from UlpCloud API (API 2.0)
async function fetchFromUlpCloud(query) {
  const apiUrl = `https://ulpcloud.site/url?k=rwldJ8XjK2yg71Jgticl&q=${encodeURIComponent(query)}&t=1`;

  try {
    console.log('Fetching from API 2:', apiUrl);
    const response = await axios.get(apiUrl, {
      timeout: 10000, // 10 second timeout
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    });

    const text = response.data;
    console.log('API 2 Raw response length:', text.length);

    const results = [];

    const lines = text.split('\n');
    console.log('API 2 Lines found:', lines.length);

    lines.forEach((line, index) => {
      const parts = line.split(':');
      if (parts.length >= 3) {
        results.push({
          url: parts[0],
          user: parts[1],
          pass: parts.slice(2).join(':'), // Handle passwords with colons
          source: 'api2',
        });
      }
    });

    console.log('API 2 Final results:', results.length);
    return results;
  } catch (error) {
    console.error('Error in API 2.0:', error.message);
    return [];
  }
}

// Helper function to send SSE event
function sendEvent(res, event, data) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

// Search endpoint with SSE
app.get('/api/search', async (req, res) => {
  const query = req.query.q;

  if (!query) {
    return res.status(400).json({ error: 'Query parameter "q" is required' });
  }

  // Set SSE headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Cache-Control');

  try {
    console.log('=== SEARCH REQUEST ===');
    console.log('Query:', query);

    // Send initial event
    sendEvent(res, 'start', { query: query });

    // Process APIs in parallel but send results as they complete
    console.log('Starting parallel API fetches...');

    let api1Results = [];
    let api2Results = [];
    let api1Done = false;
    let api2Done = false;

    const checkComplete = () => {
      if (api1Done && api2Done) {
        const allResults = [...api1Results, ...api2Results];
        const unifiedResults = allResults.map(item => ({
          url: item.url || 'N/A',
          login: item.user || item.usuario || 'N/A',
          senha: item.pass || item.senha || 'N/A',
          source: item.source
        }));

        sendEvent(res, 'complete', {
          success: true,
          query: query,
          totalResults: unifiedResults.length,
          api1Count: api1Results.length,
          api2Count: api2Results.length,
          results: unifiedResults,
        });
        res.end();
      }
    };

    fetchFromPatronHost(query).then(results => {
      api1Results = results;
      api1Done = true;
      console.log('API 1 completed with', results.length, 'results');
      sendEvent(res, 'api1', {
        results: results.map(item => ({
          url: item.url || 'N/A',
          login: item.user || item.usuario || 'N/A',
          senha: item.pass || item.senha || 'N/A',
          source: item.source
        })),
        count: results.length,
        status: results.length > 0 ? 'online' : 'maintenance'
      });
      checkComplete();
    }).catch(error => {
      console.error('API 1 error:', error);
      api1Done = true;
      sendEvent(res, 'api1', { results: [], count: 0, status: 'offline', error: error.message });
      checkComplete();
    });

    fetchFromUlpCloud(query).then(results => {
      api2Results = results;
      api2Done = true;
      console.log('API 2 completed with', results.length, 'results');
      sendEvent(res, 'api2', {
        results: results.map(item => ({
          url: item.url || 'N/A',
          login: item.user || item.usuario || 'N/A',
          senha: item.pass || item.senha || 'N/A',
          source: item.source
        })),
        count: results.length,
        status: results.length > 0 ? 'online' : 'maintenance'
      });
      checkComplete();
    }).catch(error => {
      console.error('API 2 error:', error);
      api2Done = true;
      sendEvent(res, 'api2', { results: [], count: 0, status: 'offline', error: error.message });
      checkComplete();
    });

  } catch (error) {
    console.error('Search error:', error);
    sendEvent(res, 'error', { error: 'Erro interno do servidor', details: error.message });
    res.end();
  }
});

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Start server
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`Frontend: http://localhost:${PORT}/index.html`);
  console.log(`API Health: http://localhost:${PORT}/api/health`);
});
