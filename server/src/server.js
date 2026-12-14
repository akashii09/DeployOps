const env = require('./config/env');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { connectDB } = require('./config/db');
const authRoutes = require('./routes/authRoutes');
const serviceRoutes = require('./routes/serviceRoutes');
const deploymentRoutes = require('./routes/deploymentRoutes');
const incidentRoutes = require('./routes/incidentRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const auditRoutes = require('./routes/auditRoutes');
const userRoutes = require('./routes/userRoutes');
const { apiRateLimiter } = require('./middleware/rateLimitMiddleware');
const { notFoundHandler, errorHandler } = require('./middleware/errorMiddleware');

const app = express();

// Basic security and request parsing middleware
app.use(helmet());
app.use(
  cors({
    origin: env.clientUrl,
    credentials: true,
  })
);
app.use(express.json());

// Health check route to confirm the API server is running
app.get('/api/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    message: 'DeployOps API is running',
    timestamp: new Date().toISOString(),
  });
});

// General API rate limiter (auth routes retain stricter limits)
app.use('/api', apiRateLimiter);

// Authentication and core resource routes
app.use('/api/auth', authRoutes);
app.use('/api/services', serviceRoutes);
app.use('/api/deployments', deploymentRoutes);
app.use('/api/incidents', incidentRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/audit-logs', auditRoutes);
app.use('/api/users', userRoutes);

// 404 and centralized error handling
app.use(notFoundHandler);
app.use(errorHandler);

/**
 * Connects to MongoDB first and starts the Express HTTP server
 * only after the database connection succeeds.
 */
async function startServer({
  connect = connectDB,
  port = env.port,
  validateEnv = env.validateStartupEnv,
} = {}) {
  validateEnv();
  await connect();

  return new Promise((resolve, reject) => {
    let server;
    server = app.listen(port, (err) => {
      if (err) {
        console.error('Failed to start server:', err.message);
        reject(err);
        return;
      }
      console.log(`Server running on port ${port}`);
      queueMicrotask(() => resolve(server));
    });
  });
}

// Start listening only when run directly (helps keep tests clean)
if (require.main === module) {
  startServer().catch((err) => {
    console.error('Server startup aborted:', err.message);
    process.exit(1);
  });
}

app.startServer = startServer;
module.exports = app;
