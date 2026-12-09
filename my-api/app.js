//Import Swagger and Js-YALM 
import fs from 'fs';
import * as yaml from 'js-yaml';
import swaggerUi from 'swagger-ui-express';

import express from 'express';
import createError from 'http-errors';
import logger from 'morgan';

import indexRouter from './routes/index.js';
import playersRouter from './routes/players.js';

import mongoose from 'mongoose';

import authRouter from './routes/auth.js';
app.use('/auth', authRouter);

await mongoose.connect(
  process.env.DATABASE_URL
);

const app = express();

// Parse the OpenAPI document.
// The path is resolved from this file, so it works whatever the working directory is.
const openApiDocument = yaml.load(
  fs.readFileSync(new URL('../docs/openapi_v1-0-0.yml', import.meta.url), 'utf8')
);
// Serve the Swagger UI documentation.
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openApiDocument));

app.use(logger('dev'));
app.use(express.json());

app.use('/', indexRouter);
app.use('/players', playersRouter);

// Catch 404 and forward to the error handler
app.use(function (req, res, next) {
  next(createError(404));
});

// Error handler
app.use(function (err, req, res, next) {
  res.status(err.status ?? 500);
  res.send({ message: err.message });
});

export default app;
