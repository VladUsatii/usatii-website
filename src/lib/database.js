import { neon as nativeNeon } from '@neondatabase/serverless';
import { portalDatabaseUrl } from '@/lib/portal/database';
export function neon(_connectionString,options) { return nativeNeon(portalDatabaseUrl(),options); }
