//Import Swagger and Js-YALM 
import fs from 'fs';
import * as yaml from 'js-yaml';
import swaggerUi from 'swagger-ui-express';

import express from 'express';
import createError from 'http-errors';
import logger from 'morgan';

import indexRouter from './routes/index.js';
import playersRouter from './routes/players.js';
import authRouter from './routes/auth.js';

import mongoose from 'mongoose';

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

app.use(express.json());

app.use(logger('dev'));

app.use('/', indexRouter);
app.use('/auth', authRouter)
app.use('/players', playersRouter);

// Catch 404 and forward to the error handler
app.use(function (req, res, next) {
  next(createError(404));
});

// Gestionnaire central d'erreurs
app.use((err, req, res, next) => {
  if (err.code === 11000) {                       // index unique violé
    return res.status(409).json({ message: 'Already exists', fields: err.keyValue });
  }
  if (err.name === 'ValidationError') {           // validation Mongoose
    const errors = Object.values(err.errors).map(e => ({ field: e.path, message: e.message }));
    return res.status(422).json({ errors });
  }
  if (err.name === 'CastError') {                 // id invalide
    return res.status(404).json({ message: 'Not found' });
  }
  if (err.status === 422 && err.errors) {         // CHANGEMENT 2 : 422 avec détail des champs
    return res.status(422).json({ message: err.message, errors: err.errors });
  }
  if (!err.status || err.status >= 500) console.error(err);   // CHANGEMENT 3
  
  const status = err.status ?? 500;
  res.status(status).json({
    message: status === 500 ? 'Internal server error' : err.message,
  });
});

export default app;
