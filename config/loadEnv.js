import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load backend/.env before other server modules initialize (including Firebase).
dotenv.config({ path: path.join(__dirname, '..', '.env') });

// Also support a project-root .env for existing deployments.
dotenv.config({ path: path.join(__dirname, '..', '..', '.env') });
