import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { Types } from "mongoose";
import { env } from "../config/env";
import { Organisation, Role } from "../models";

export interface AuthContext {
  userId: string;
  orgId?: string;
  role: Role;
  name: string;
  phone: string;
  hostelIds: string[];
  residentId?: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function signToken(payload: AuthContext): string {
  return jwt.sign(payload, env.jwtSecret, { expiresIn: env.jwtExpiresIn as jwt.SignOptions["expiresIn"] });
}

/**
 * Verifies JWT and attaches auth context (orgId NEVER comes from request body).
 * Enforces ORG-4: if an organisation is suspended or read_only, mutating requests are blocked.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    const token = header.slice(7);
    const decoded = jwt.verify(token, env.jwtSecret) as AuthContext;
    req.auth = decoded;

    // If org user, check org status for suspension / read-only enforcement (ORG-4)
    if (decoded.role !== "super_admin" && decoded.orgId) {
      const org = await Organisation.findById(decoded.orgId).select("subscriptionStatus").lean();
      if (!org) {
        res.status(401).json({ error: "Organisation not found" });
        return;
      }
      const isWrite = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method);
      if (isWrite && (org.subscriptionStatus === "suspended" || org.subscriptionStatus === "read_only")) {
        res.status(403).json({
          error: `Organisation is ${org.subscriptionStatus.replace("_", " ")}. Data is currently read-only.`,
          code: "ORG_READ_ONLY",
        });
        return;
      }
    }

    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}

export function requireRoles(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    if (!roles.includes(req.auth.role)) {
      res.status(403).json({ error: `Access denied for role: ${req.auth.role}` });
      return;
    }
    next();
  };
}

/**
 * Returns a MongoDB filter scoped strictly to the signed-in user's organisation.
 * Throws if an org-level route is called without orgId.
 */
export function getOrgFilter(req: Request, requestedHostelId?: string): Record<string, unknown> {
  if (!req.auth) throw new Error("Missing auth context");
  const filter: Record<string, unknown> = {};

  if (req.auth.role !== "super_admin") {
    if (!req.auth.orgId) throw new Error("Missing orgId in auth token");
    filter.orgId = new Types.ObjectId(req.auth.orgId);
  }

  // Wardens, accountants, guards only see their assigned hostels
  const scopedRoles: Role[] = ["warden", "accountant", "guard"];
  if (scopedRoles.includes(req.auth.role) && req.auth.hostelIds.length > 0) {
    if (requestedHostelId) {
      if (!req.auth.hostelIds.includes(requestedHostelId)) {
        throw Object.assign(new Error("Access denied to this hostel"), { statusCode: 403 });
      }
      filter.hostelId = new Types.ObjectId(requestedHostelId);
    } else {
      filter.hostelId = { $in: req.auth.hostelIds.map((id) => new Types.ObjectId(id)) };
    }
  } else if (requestedHostelId && Types.ObjectId.isValid(requestedHostelId)) {
    filter.hostelId = new Types.ObjectId(requestedHostelId);
  }

  return filter;
}

export function canAccessHostel(req: Request, hostelId: string): boolean {
  if (!req.auth) return false;
  if (req.auth.role === "super_admin" || req.auth.role === "owner") return true;
  return req.auth.hostelIds.includes(hostelId);
}
