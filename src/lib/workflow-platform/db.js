import 'server-only';
import { neon } from '@neondatabase/serverless';
import { portalDatabaseUrl } from '@/lib/portal/database';
let client;
export function getWorkFlowSql() { return client ||= neon(portalDatabaseUrl()); }
