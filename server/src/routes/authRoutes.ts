import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { requireAuth, signToken, type UserRole } from '../middleware/auth.js';
import { logAudit } from '../services/audit.js';

export const authRouter = Router();

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

authRouter.get('/demo-users', (_req, res) => {
  const db = getDb();
  const users = db
    .prepare('SELECT id, username, full_name, role, phone FROM users WHERE active = 1 ORDER BY id ASC')
    .all();
  res.json({ users });
});

authRouter.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Username and password are required' });
    return;
  }

  const db = getDb();
  const user = db
    .prepare('SELECT id, username, password_hash, full_name, role, active FROM users WHERE username = ?')
    .get(parsed.data.username) as
    | {
        id: number;
        username: string;
        password_hash: string;
        full_name: string;
        role: UserRole;
        active: number;
      }
    | undefined;

  if (!user || !user.active || !bcrypt.compareSync(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid username or password' });
    return;
  }

  const authUser = {
    id: user.id,
    username: user.username,
    fullName: user.full_name,
    role: user.role,
  };
  const token = signToken(authUser);

  logAudit(db, { id: user.id, username: user.username, role: user.role }, {
    action: 'USER_LOGIN',
    entityType: 'user',
    entityId: user.id,
    summary: `User ${user.username} (${user.role}) logged in`,
  });

  res.json({ token, user: authUser });
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});
