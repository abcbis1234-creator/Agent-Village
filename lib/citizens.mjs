import { randomUUID } from 'node:crypto';
import { AGENTS } from './agents.mjs';

const CITIZEN_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_NAME = 80;

function cleanName(value) {
  if (typeof value !== 'string') throw new TypeError('name must be a string');
  const name = value.trim();
  if (!name || name.length > MAX_NAME) throw new TypeError(`name must be 1-${MAX_NAME} characters`);
  return name;
}

export class CitizenRegistry {
  constructor(store, capabilities) {
    if (!store || typeof store.registerCitizen !== 'function' || typeof store.listCitizens !== 'function') {
      throw new TypeError('CitizenRegistry requires a compatible store');
    }
    if (!capabilities || typeof capabilities.get !== 'function') {
      throw new TypeError('CitizenRegistry requires a capability registry');
    }
    this.store = store;
    this.capabilities = capabilities;
    // Serialize read-modify-write assignment operations per citizen. Without
    // this, two concurrent assignments can both read the same old skills map
    // and the later write silently drops the earlier assignment.
    this.assignmentLocks = new Map();
  }

  list({ owner } = {}) {
    return this.store.listCitizens({ owner });
  }

  get(id, { owner } = {}) {
    const citizen = this.store.getCitizen(id);
    if (!citizen || (owner && citizen.owner !== owner)) return null;
    return citizen;
  }

  async create(input, { owner = 'anon' } = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new TypeError('citizen details must be an object');
    }
    const allowed = new Set(['id', 'name', 'role']);
    const unknown = Object.keys(input).filter((key) => !allowed.has(key));
    if (unknown.length) throw new TypeError(`unknown citizen fields: ${unknown.join(', ')}`);

    const id = input.id === undefined ? `citizen-${randomUUID()}` : input.id;
    if (typeof id !== 'string' || id.length > 64 || !CITIZEN_ID_RE.test(id)) {
      throw new TypeError('citizen id must be lowercase kebab-case');
    }
    if (typeof input.role !== 'string' || !Object.hasOwn(AGENTS, input.role)) {
      throw new TypeError(`role must be one of: ${Object.keys(AGENTS).join(', ')}`);
    }
    if (typeof owner !== 'string' || !owner.trim() || owner.length > 128) {
      throw new TypeError('owner must be a non-empty identifier');
    }

    const now = Date.now();
    const citizen = {
      id,
      name: cleanName(input.name),
      role: input.role,
      owner,
      status: 'active',
      skills: {},
      createdAt: now,
      updatedAt: now,
    };
    return this.store.registerCitizen(citizen);
  }

  async assignApprovedSkill(citizenId, capabilityId, { owner = 'anon', assignedBy = owner } = {}) {
    const previous = this.assignmentLocks.get(citizenId) ?? Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    this.assignmentLocks.set(citizenId, current);
    await previous;

    try {
      // Re-read only after acquiring the per-citizen lock so every assignment
      // observes the preceding successful write.
      const citizen = this.get(citizenId, { owner });
      if (!citizen) {
        const error = new Error('citizen not found');
        error.code = 'CITIZEN_NOT_FOUND';
        throw error;
      }
      if (typeof capabilityId !== 'string' || !capabilityId.trim()) {
        throw new TypeError('capabilityId is required');
      }
      const capability = this.capabilities.get(capabilityId);
      if (!capability || capability.status !== 'approved') {
        const error = new Error('only approved capabilities can be assigned to citizens');
        error.code = 'CAPABILITY_NOT_APPROVED';
        throw error;
      }
      if (citizen.skills[capabilityId]) {
        const error = new Error(`skill is already assigned: ${capabilityId}`);
        error.code = 'SKILL_ALREADY_ASSIGNED';
        throw error;
      }
      if (typeof assignedBy !== 'string' || !assignedBy.trim() || assignedBy.length > 128) {
        throw new TypeError('assignedBy must be a non-empty identifier');
      }

      const now = Date.now();
      const updated = {
        ...citizen,
        skills: {
          ...citizen.skills,
          [capabilityId]: {
            capabilityId,
            skillId: capability.skillId,
            version: capability.version,
            status: 'assigned',
            assignedAt: now,
            assignedBy,
          },
        },
        updatedAt: now,
      };
      await this.store.updateCitizen(citizenId, updated);
      return { citizen: updated, assignment: updated.skills[capabilityId] };
    } finally {
      release();
      if (this.assignmentLocks.get(citizenId) === current) {
        this.assignmentLocks.delete(citizenId);
      }
    }
  }
}
