/**
 * Server-side validation helpers for Students, Staff, Phones, and Leave Requests.
 * Mirrors services/validation.ts so empty / whitespace / invalid inputs are rejected
 * even when called directly via API.
 */

export function isBlank(value) {
  return value === null || value === undefined || String(value).trim().length === 0;
}

export function isValidIndianPhone(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return false;
  return /^\d{10}$/.test(String(value));
}

export function isValidEmail(value) {
  if (isBlank(value)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value).trim());
}

export function isValidAadhaar(value, allowMasked = false) {
  if (isBlank(value)) return false;
  const s = String(value).trim();
  if (allowMasked && /^X{4}-X{4}-\d{4}$/i.test(s)) return true;
  return /^\d{12}$/.test(s.replace(/\s+/g, ''));
}

export function validateStudentPayload(body, isUpdate = false) {
  const errors = {};
  const check = (key, msg) => {
    if (!isUpdate || key in body) {
      if (isBlank(body[key])) errors[key] = msg;
    }
  };

  check('firstName', 'First name is required');
  check('lastName', 'Last name is required');
  check('gender', 'Gender is required');
  check('dob', 'Date of birth is required');
  check('program', 'Program is required');
  check('dateOfJoining', 'Joining date is required');
  check('motherName', "Mother's name is required");
  check('fatherName', "Father's name is required");
  check('address', 'Residential address is required');
  check('busRoute', 'Bus route or pickup option is required');

  if (!isUpdate || 'parentPhone' in body) {
    if (isBlank(body.parentPhone)) errors.parentPhone = 'Primary 10-digit mobile number is required';
    else if (!isValidIndianPhone(body.parentPhone)) errors.parentPhone = 'Primary phone must be exactly 10 digits (numbers only)';
  }

  if (!isUpdate || 'parentEmail' in body) {
    if (isBlank(body.parentEmail)) errors.parentEmail = 'Primary email address is required';
    else if (!isValidEmail(body.parentEmail)) errors.parentEmail = 'Invalid email address';
  }

  if ('fatherEmail' in body && !isBlank(body.fatherEmail) && !isValidEmail(body.fatherEmail)) {
    errors.fatherEmail = 'Invalid father email address';
  }

  if ('username' in body && !isBlank(body.username)) {
    const u = String(body.username).trim();
    if (!/^[a-zA-Z0-9._-]{4,40}$/.test(u)) errors.username = 'Username must be 4-40 chars (letters, digits, ., _, -)';
    else if (/^\d{10}$/.test(u)) errors.username = 'Username cannot be a 10-digit phone number';
  }

  if (!isUpdate) {
    if (isBlank(body.password) || String(body.password).trim().length < 6) {
      errors.password = 'Password (min 6 characters) is required';
    }
  } else if ('password' in body && !isBlank(body.password) && String(body.password).trim().length < 6) {
    errors.password = 'New password must be at least 6 characters';
  }

  if (!isUpdate || 'emergencyContact' in body) {
    const ec = body.emergencyContact;
    if (!ec || typeof ec !== 'object') {
      errors['emergencyContact.name'] = 'Emergency contact is required';
    } else {
      if (isBlank(ec.name)) errors['emergencyContact.name'] = 'Emergency contact name is required';
      if (isBlank(ec.relationship)) errors['emergencyContact.relationship'] = 'Relationship is required';
      if (isBlank(ec.phone)) errors['emergencyContact.phone'] = 'Emergency 10-digit phone is required';
      else if (!isValidIndianPhone(ec.phone)) errors['emergencyContact.phone'] = 'Emergency phone must be exactly 10 digits';
    }
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateStaffPayload(body, isUpdate = false) {
  const errors = {};
  const check = (key, msg) => {
    if (!isUpdate || key in body) {
      if (isBlank(body[key])) errors[key] = msg;
    }
  };

  check('firstName', 'First name is required');
  check('lastName', 'Last name is required');
  check('role', 'Role is required');
  check('dateOfJoining', 'Joining date is required');

  if (!isUpdate || 'phone' in body) {
    if (isBlank(body.phone)) errors.phone = '10-digit phone number is required';
    else if (!isValidIndianPhone(body.phone)) errors.phone = 'Phone number must be exactly 10 digits (numbers only)';
  }

  if (!isUpdate || 'email' in body) {
    if (isBlank(body.email)) errors.email = 'Email address is required';
    else if (!isValidEmail(body.email)) errors.email = 'Invalid email address';
  }

  if (!isUpdate || 'aadhaarNumber' in body) {
    if (isBlank(body.aadhaarNumber)) errors.aadhaarNumber = 'Aadhaar number is required';
    else if (!isValidAadhaar(body.aadhaarNumber, isUpdate)) errors.aadhaarNumber = 'Aadhaar must be 12 digits';
  }

  if ('username' in body && !isBlank(body.username)) {
    const u = String(body.username).trim();
    if (!/^[a-zA-Z0-9._-]{4,40}$/.test(u)) errors.username = 'Username must be 4-40 chars (letters, digits, ., _, -)';
    else if (/^\d{10}$/.test(u)) errors.username = 'Username cannot be a 10-digit phone number';
  }

  if (!isUpdate) {
    if (isBlank(body.password) || String(body.password).trim().length < 6) {
      errors.password = 'Password (min 6 characters) is required';
    }
  } else if ('password' in body && !isBlank(body.password) && String(body.password).trim().length < 6) {
    errors.password = 'New password must be at least 6 characters';
  }

  if (!isUpdate || 'emergencyContact' in body) {
    const ec = body.emergencyContact;
    if (!ec || typeof ec !== 'object') {
      errors['emergencyContact.firstName'] = 'Emergency contact is required';
    } else {
      if (isBlank(ec.firstName)) errors['emergencyContact.firstName'] = 'Emergency contact name is required';
      if (isBlank(ec.relationship)) errors['emergencyContact.relationship'] = 'Relationship is required';
      if (isBlank(ec.phone)) errors['emergencyContact.phone'] = 'Emergency 10-digit phone is required';
      else if (!isValidIndianPhone(ec.phone)) errors['emergencyContact.phone'] = 'Emergency phone must be exactly 10 digits';
    }
  }

  return { valid: Object.keys(errors).length === 0, errors };
}
