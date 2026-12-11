/* Persistent completed-tournament history. Uses /data on Fly when mounted. */
'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '.data');
const FILE = path.join(DATA_DIR, 'history.json');
let games = [];
let loaded = false;

function load() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = fs.readFileSync(FILE, 'utf8');
    const parsed = JSON.parse(raw);
    games = Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    games = [];
  }
}

function save() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(games, null, 2));
  } catch (err) {
    console.error('History save failed:', err.message);
  }
}

function all() {
  load();
  return games;
}

function add(game) {
  load();
  games.unshift(game);
  games = games.slice(0, 30);
  save();
}

module.exports = { all, add, file: FILE };
