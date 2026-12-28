import fs from 'fs';
import * as yaml from 'js-yaml';
import swaggerUi from 'swagger-ui-express';

import express from 'express';
import createError from 'http-errors';
import logger from 'morgan';
import mongoose from 'mongoose';

import './models/index.js';

import indexRouter from './routes/index.js';
import playersRouter from './routes/players.js';
import authRouter from './routes/auth.js';
import skillsRouter from './routes/skills.js';
import weirdosRouter from './routes/weirdos.js';
import gamesRouter from './routes/games.js';
import leaderboardRouter from './routes/leaderboard.js';
import roomsRouter from './routes/rooms.js';

await mongoose.connect(process.env.DATABASE_URL);
console.log(`Connecté à la base « ${mongoose.connection.name} »`);

// Crée les collections et les index de chaque modèle, puis attend que ce soit terminé
await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
console.log(
  'Collections prêtes :',
  Object.values(mongoose.models).map((model) => model.collection.name).join(', ')
);

const app = express();

const openApiDocument = yaml.load(
  fs.readFileSync(new URL('../docs/openapi_v3-0-0.yml', import.meta.url), 'utf8')
);
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openApiDocument));

// Log requests (except in test mode).
if (process.env.NODE_ENV !== 'test') {
  app.use(logger('dev'));
}

app.use(express.json());

app.use('/', indexRouter);
app.use('/auth', authRouter);
app.use('/players', playersRouter);
app.use('/skills', skillsRouter);
app.use('/weirdos', weirdosRouter);
app.use('/games', gamesRouter);
app.use('/leaderboard', leaderboardRouter);
app.use('/rooms', roomsRouter);

// Catch 404 and forward to the error handler
app.use(function (req, res, next) {
  next(createError(404));
});

// Error handler
app.use((err, req, res, next) => {  
  // Doublon sur un index unique -> 409
  if (err.code === 11000) {
    const [field] = Object.keys(err.keyValue ?? {});
    return res.status(409).send({ message: `${field} already exists` });
  }

  // Validation Mongoose -> 422
  if (err.name === 'ValidationError') {
    const errors = Object.fromEntries(
      Object.entries(err.errors).map(([path, e]) => [path, e.message])
    );
    return res.status(422).send({ message: 'Validation failed', errors });
  }

  // Validation faite à la main dans les routes (createError(422, ..., { errors }))
  if (err.status === 422 && err.errors) {
    return res.status(422).send({ message: err.message, errors: err.errors });
  }

  // Id malformé qui n'a pas été attrapé avant
  if (err.name === 'CastError') {
    return res.status(404).send({ message: 'Not found' });
  }

  if (!err.status || err.status >= 500) console.error(err);
  const status = err.status ?? 500;
  const body = { message: status === 500 ? 'Internal server error' : err.message };
  // Code métier pour l'app (ex. createError(409, msg, { code: 'WEIRDO_PERFECT' })).
  // err.expose n'est vrai que pour les 4xx : un code interne (ex. ECONNREFUSED) reste caché.
  if (err.expose && err.code) body.code = err.code;
  res.status(status).send(body);
});

export default app;
