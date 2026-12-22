/**
 * Shared Frontend & Validation Helpers for JOIS LMS.
 * Mirrors server-side validation rules in server/validation.js.
 */

export const RELATIONSHIP_OPTIONS = [
  'Father',
  'Mother',
  'Guardian',
  'Grandfather',
  'Grandmother',
  'Other'
] as const;

export type RelationshipOption = typeof RELATIONSHIP_OPTIONS[number];

export function isBlank(value: unknown): boolean {
  return value === null || value === undefined || String(value).trim().length === 0;
}

/** Strict 10-digit Indian mobile validation — rejects alphabets, symbols, spaces, <10 and >10 digits. */
export function isValidIndianPhone(value: unknown): boolean {
  if (typeof value !== 'string' && typeof value !== 'number') return false;
  return /^\d{10}$/.test(String(value));
}

export function isValidEmail(value: unknown): boolean {
  if (isBlank(value)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value).trim());
}

export function isValidAadhaar(value: unknown, allowMasked = false): boolean {
  if (isBlank(value)) return false;
  const s = String(value).trim();
  if (allowMasked && /^X{4}-X{4}-\d{4}$/i.test(s)) return true;
  return /^\d{12}$/.test(s.replace(/\s+/g, ''));
}

export function isPresetRelationship(value?: string | null): boolean {
  if (!value) return false;
  return (RELATIONSHIP_OPTIONS as readonly string[]).includes(value) && value !== 'Other';
}

export function normalizePortalUsername(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 40);
}

export interface ValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

export function validateStudentForm(form: any, isEditing: boolean): ValidationResult {
  const errors: Record<string, string> = {};

  if (isBlank(form.firstName)) errors.firstName = 'First name is required.';
  if (isBlank(form.lastName)) errors.lastName = 'Last name is required.';
  if (isBlank(form.gender)) errors.gender = 'Please select a gender.';
  if (isBlank(form.dob)) errors.dob = 'Date of birth is required.';
  if (isBlank(form.program)) errors.program = 'Please select a program.';
  if (isBlank(form.dateOfJoining)) errors.dateOfJoining = 'Joining date is required.';
  if (isBlank(form.motherName)) errors.motherName = "Mother's name is required.";
  if (isBlank(form.fatherName)) errors.fatherName = "Father's name is required.";
  if (isBlank(form.address)) errors.address = 'Residential address is required.';
  if (isBlank(form.busRoute)) errors.busRoute = 'Bus route or pickup option is required.';

  if (isBlank(form.parentPhone)) {
    errors.parentPhone = 'Primary 10-digit mobile number is required.';
  } else if (!isValidIndianPhone(form.parentPhone)) {
    errors.parentPhone = 'Enter exactly 10 digits (numbers only, no letters or symbols).';
  }

  if (isBlank(form.parentEmail)) {
    errors.parentEmail = 'Primary email address is required.';
  } else if (!isValidEmail(form.parentEmail)) {
    errors.parentEmail = 'Enter a valid email address.';
  }

  if (!isBlank(form.fatherEmail) && !isValidEmail(form.fatherEmail)) {
    errors.fatherEmail = 'Enter a valid email address.';
  }

  if (form.username !== undefined && !isBlank(form.username)) {
    const cleanUser = String(form.username).trim();
    if (!/^[a-zA-Z0-9._-]{4,40}$/.test(cleanUser)) {
      errors.username = 'Username must be 4–40 chars (letters, numbers, ., _, -).';
    } else if (/^\d{10}$/.test(cleanUser)) {
      errors.username = 'Username cannot be a 10-digit phone number. Use a unique ID (e.g. par.aarav01).';
    }
  }

  if (!isEditing) {
    if (isBlank(form.password)) {
      errors.password = 'Portal password is required.';
    } else if (String(form.password).trim().length < 6) {
      errors.password = 'Password must be at least 6 characters.';
    }
  } else if (!isBlank(form.password) && String(form.password).trim().length < 6) {
    errors.password = 'New password must be at least 6 characters.';
  }

  const ec = form.emergencyContact || {};
  if (isBlank(ec.name)) errors['emergencyContact.name'] = 'Emergency contact name is required.';
  if (isBlank(ec.relationship)) {
    errors['emergencyContact.relationship'] = 'Please select or enter a relationship.';
  }
  if (isBlank(ec.phone)) {
    errors['emergencyContact.phone'] = 'Emergency 10-digit phone number is required.';
  } else if (!isValidIndianPhone(ec.phone)) {
    errors['emergencyContact.phone'] = 'Enter exactly 10 digits (numbers only).';
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateStaffForm(form: any, isEditing: boolean): ValidationResult {
  const errors: Record<string, string> = {};

  if (isBlank(form.firstName)) errors.firstName = 'First name is required.';
  if (isBlank(form.lastName)) errors.lastName = 'Last name is required.';
  if (isBlank(form.role)) errors.role = 'Please select a staff role.';
  if (isBlank(form.dateOfJoining)) errors.dateOfJoining = 'Joining date is required.';

  if (isBlank(form.phone)) {
    errors.phone = '10-digit mobile number is required.';
  } else if (!isValidIndianPhone(form.phone)) {
    errors.phone = 'Enter exactly 10 digits (numbers only, no letters or symbols).';
  }

  if (isBlank(form.email)) {
    errors.email = 'Email address is required.';
  } else if (!isValidEmail(form.email)) {
    errors.email = 'Enter a valid email address.';
  }

  if (isBlank(form.aadhaarNumber)) {
    errors.aadhaarNumber = 'Aadhaar number is required.';
  } else if (!isValidAadhaar(form.aadhaarNumber, isEditing)) {
    errors.aadhaarNumber = 'Enter a valid 12-digit Aadhaar number.';
  }

  if (form.username !== undefined && !isBlank(form.username)) {
    const cleanUser = String(form.username).trim();
    if (!/^[a-zA-Z0-9._-]{4,40}$/.test(cleanUser)) {
      errors.username = 'Username must be 4–40 chars (letters, numbers, ., _, -).';
    } else if (/^\d{10}$/.test(cleanUser)) {
      errors.username = 'Username cannot be a 10-digit phone number. Use a unique ID (e.g. emp.priya01).';
    }
  }

  if (!isEditing) {
    if (isBlank(form.password)) {
      errors.password = 'Portal password is required.';
    } else if (String(form.password).trim().length < 6) {
      errors.password = 'Password must be at least 6 characters.';
    }
  } else if (!isBlank(form.password) && String(form.password).trim().length < 6) {
    errors.password = 'New password must be at least 6 characters.';
  }

  const ec = form.emergencyContact || {};
  if (isBlank(ec.firstName)) errors['emergencyContact.firstName'] = 'Emergency contact name is required.';
  if (isBlank(ec.relationship)) {
    errors['emergencyContact.relationship'] = 'Please select or enter a relationship.';
  }
  if (isBlank(ec.phone)) {
    errors['emergencyContact.phone'] = 'Emergency 10-digit phone number is required.';
  } else if (!isValidIndianPhone(ec.phone)) {
    errors['emergencyContact.phone'] = 'Enter exactly 10 digits (numbers only).';
  }

  return { valid: Object.keys(errors).length === 0, errors };
}
