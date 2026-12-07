import { portalSql } from './database';

export async function ensureEmployeeProfiles() {
  await portalSql`CREATE TABLE IF NOT EXISTS portal_employee_profiles (
    user_id BIGINT PRIMARY KEY REFERENCES portal_users(id) ON DELETE CASCADE,
    name TEXT, position TEXT, department TEXT, specialty TEXT, years_experience INT,
    availability TEXT, photo BYTEA, photo_updated_at TIMESTAMPTZ
  )`;
}
