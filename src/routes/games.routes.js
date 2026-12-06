import { json, Router } from 'express';
import { createGame, deleteGame, getGameById, getGames, getSuggestions, updateGame } from '../controllers/games.controller.js';

const router = Router();
const readJson = json({ limit: '1mb' });

router.get('/', getGames);
router.post('/', readJson, createGame);
router.get('/suggestions', getSuggestions);
router.get('/:id', getGameById);
router.put('/:id', readJson, updateGame);
router.delete('/:id', deleteGame);

export default router;
