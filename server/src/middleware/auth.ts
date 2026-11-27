import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { getDb } from '../db/connection.js';

export type UserRole = 'salesman' | 'admin' | 'production' | 'auditor' | 'owner';

export interface AuthUser {
  id: number;
  username: string;
  fullName: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const JWT_SECRET = process.env.JWT_SECRET || 'cauvery-crunch-dev-secret-nit-trichy-2026';

export function signToken(user: AuthUser): string {
  return jwt.sign(user, JWT_SECRET, { expiresIn: '24h' });
}

export function verifyToken(token: string): AuthUser {
  return jwt.verify(token, JWT_SECRET) as AuthUser;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  const queryToken = typeof req.query.token === 'string' ? req.query.token : undefined;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : queryToken;

  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  try {
    const decoded = verifyToken(token);
    const db = getDb();
    const row = db
      .prepare('SELECT id, username, full_name, role, active FROM users WHERE id = ?')
      .get(decoded.id) as
      | { id: number; username: string; full_name: string; role: UserRole; active: number }
      | undefined;

    if (!row || !row.active) {
      res.status(401).json({ error: 'User account inactive or not found' });
      return;
    }

    req.user = {
      id: row.id,
      username: row.username,
      fullName: row.full_name,
      role: row.role,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication token' });
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.user.role === 'auditor' && req.method !== 'GET') {
      res.status(403).json({ error: 'Auditor role is strictly read-only' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        error: `Access denied for role "${req.user.role}". Required: ${allowedRoles.join(', ')}`,
      });
      return;
    }
    next();
  };
}
