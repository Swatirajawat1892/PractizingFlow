import { Request, Response, NextFunction } from "express";
import { storage } from "./storage";
import type { ApiKey, ApiKeyScope } from "@shared/schema";

export interface ApiKeyAuthRequest extends Request {
  apiKey?: ApiKey;
  authMethod?: 'session' | 'api_key';
}

const scopeHierarchy: Record<ApiKeyScope, ApiKeyScope[]> = {
  'admin': ['admin', 'read_write', 'read_only'],
  'read_write': ['read_write', 'read_only'],
  'read_only': ['read_only'],
};

function hasRequiredScope(keyScope: ApiKeyScope, requiredScope: ApiKeyScope): boolean {
  return scopeHierarchy[keyScope]?.includes(requiredScope) ?? false;
}

export function apiKeyAuth(requiredScope: ApiKeyScope = 'read_only') {
  return async (req: ApiKeyAuthRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    const apiKeyHeader = req.headers['x-api-key'];
    
    let rawKey: string | undefined;
    
    if (authHeader?.startsWith('Bearer dk_live_')) {
      rawKey = authHeader.substring(7);
    } else if (typeof apiKeyHeader === 'string' && apiKeyHeader.startsWith('dk_live_')) {
      rawKey = apiKeyHeader;
    }
    
    if (!rawKey) {
      return res.status(401).json({ 
        message: 'API key required. Provide via Authorization: Bearer <key> or x-api-key header.' 
      });
    }
    
    const result = await storage.validateApiKey(rawKey);
    
    if (!result.valid || !result.key) {
      return res.status(401).json({ message: result.error || 'Invalid API key' });
    }
    
    if (!hasRequiredScope(result.key.scope as ApiKeyScope, requiredScope)) {
      return res.status(403).json({ 
        message: `Insufficient permissions. Required scope: ${requiredScope}, your scope: ${result.key.scope}` 
      });
    }
    
    req.apiKey = result.key;
    req.authMethod = 'api_key';
    
    next();
  };
}

export function sessionOrApiKeyAuth(requiredScope: ApiKeyScope = 'read_only') {
  return async (req: ApiKeyAuthRequest, res: Response, next: NextFunction) => {
    if ((req as any).isAuthenticated?.()) {
      req.authMethod = 'session';
      return next();
    }
    
    const authHeader = req.headers.authorization;
    const apiKeyHeader = req.headers['x-api-key'];
    
    let rawKey: string | undefined;
    
    if (authHeader?.startsWith('Bearer dk_live_')) {
      rawKey = authHeader.substring(7);
    } else if (typeof apiKeyHeader === 'string' && apiKeyHeader.startsWith('dk_live_')) {
      rawKey = apiKeyHeader;
    }
    
    if (!rawKey) {
      return res.status(401).json({ 
        message: 'Authentication required. Sign in or provide API key via Authorization: Bearer <key> or x-api-key header.' 
      });
    }
    
    const result = await storage.validateApiKey(rawKey);
    
    if (!result.valid || !result.key) {
      return res.status(401).json({ message: result.error || 'Invalid API key' });
    }
    
    if (!hasRequiredScope(result.key.scope as ApiKeyScope, requiredScope)) {
      return res.status(403).json({ 
        message: `Insufficient permissions. Required scope: ${requiredScope}, your scope: ${result.key.scope}` 
      });
    }
    
    req.apiKey = result.key;
    req.authMethod = 'api_key';
    
    next();
  };
}

export function requireApiKeyScope(requiredScope: ApiKeyScope) {
  return (req: ApiKeyAuthRequest, res: Response, next: NextFunction) => {
    if (req.authMethod !== 'api_key' || !req.apiKey) {
      return next();
    }
    
    if (!hasRequiredScope(req.apiKey.scope as ApiKeyScope, requiredScope)) {
      return res.status(403).json({ 
        message: `Insufficient permissions. Required scope: ${requiredScope}, your scope: ${req.apiKey.scope}` 
      });
    }
    
    next();
  };
}
