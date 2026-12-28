import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';

import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { WSClient } from 'wsmini/client';

import app from '../app.js';
import Player from '../models/player.js';
import { sendToPlayer, startRealtime, stopRealtime } from '../realtime/wsServer.js';
import { cleanUpDatabase, generateValidJwt } from './utils.js';

describe('WebSocket /ws', function () {
  let server, url, me, other;
  let clients = [];

  // Un vrai serveur sur un port libre (0 = choisi par le système), comme dans bin/start.js
  before(async function () {
    server = http.createServer(app).listen(0);
    await once(server, 'listening');
    startRealtime(server);
    url = `ws://127.0.0.1:${server.address().port}/ws`;
  });

  beforeEach(async function () {
    await cleanUpDatabase();
    me = await Player.create({ pseudo: 'Player1', passwordHash: 'not-a-real-hash' });
    other = await Player.create({ pseudo: 'Player2', passwordHash: 'not-a-real-hash' });
  });

  afterEach(function () {
    clients.forEach((client) => client.close());
    clients = [];
  });

  after(async function () {
    stopRealtime();
    server.close();
    await mongoose.disconnect();
  });

  // Connecte un client avec ce token ; échoue si le serveur refuse
  async function connect(token) {
    const client = new WSClient(url);
    clients.push(client);
    await client.connect(token);
    return client;
  }

  // Attend le prochain message du canal d'un joueur, sans demander d'abonnement au serveur :
  // si le message arrive, c'est que le serveur a bien ajouté la connexion au canal.
  function nextMessage(client, player) {
    return new Promise((resolve) => client.once(`ws:chan:player:${player.id}`, resolve));
  }

  it('should refuse a connection without a valid token', async function () {
    const expired = jwt.sign({ role: 'player' }, process.env.JWT_SECRET, { subject: me.id, expiresIn: -10 });
    const wrongSecret = jwt.sign({ role: 'player' }, 'another-secret', { subject: me.id });

    for (const token of [null, 'not-a-jwt', expired, wrongSecret]) {
      await assert.rejects(connect(token), { message: 'WS auth failed' });
    }
  });

  it('should add every connection of a player to their channel', async function () {
    const phone = await connect(generateValidJwt(me));
    const laptop = await connect(generateValidJwt(me));
    const received = Promise.all([nextMessage(phone, me), nextMessage(laptop, me)]);

    assert.equal(sendToPlayer(me.id, 'test', { hello: 'world' }), true);

    const expected = { type: 'test', payload: { hello: 'world' } };
    assert.deepEqual(await received, [expected, expected]);
  });

  it('should not send the messages of a player to another player', async function () {
    const mine = await connect(generateValidJwt(me));
    const theirs = await connect(generateValidJwt(other));
    // On écoute tout ce que l'autre joueur reçoit, quel que soit le canal
    const rawMessages = [];
    theirs.wsClient.addEventListener('message', (event) => rawMessages.push(JSON.parse(event.data)));

    const received = nextMessage(mine, me);
    sendToPlayer(me.id, 'secret', {});
    await received;
    // Un message pour l'autre joueur, envoyé après : quand il arrive, le premier serait déjà arrivé
    const last = nextMessage(theirs, other);
    sendToPlayer(other.id, 'last', {});
    await last;

    assert.deepEqual(rawMessages.map((message) => message.msg.type), ['last']);
  });

  it('should only let a player subscribe to their own channel', async function () {
    await connect(generateValidJwt(me));
    const theirs = await connect(generateValidJwt(other));

    assert.equal(await theirs.sub(`player:${other.id}`, () => {}), 'Subscribed');
    await assert.rejects(theirs.sub(`player:${me.id}`, () => {}), { message: 'Subscription denied' });
  });

  it('should not let a client publish in a player channel', async function () {
    const mine = await connect(generateValidJwt(me));

    await assert.rejects(mine.pub(`player:${me.id}`, { type: 'fake' }), {
      message: 'Users cannot pub on this chan'
    });
  });

  it('should return false once the last device of the player is disconnected', async function () {
    const phone = await connect(generateValidJwt(me));
    const laptop = await connect(generateValidJwt(me));

    phone.close();
    laptop.close();

    // Le serveur apprend la déconnexion un peu plus tard : on réessaie pendant 2 secondes au plus
    let connected = true;
    for (let i = 0; i < 100 && connected; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      connected = sendToPlayer(me.id, 'test', {});
    }
    assert.equal(connected, false);
  });
});
