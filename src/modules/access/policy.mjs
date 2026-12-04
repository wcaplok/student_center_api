
export const ROLES = Object.freeze({
  admin: {
    name: 'Administrator',
    description: 'Manage all students, accounts, and role assignments.',
    permissions: ['read', 'create', 'edit', 'delete'],
    scope: 'All students',
  },
  teacher: {
    name: 'Teacher',
    description: 'View and update student records. Cannot add or delete students or manage accounts.',
    permissions: ['read', 'edit'],
    scope: 'All students',
  },
  student: {
    name: 'Student',
    description: 'View only the student profile linked to your account.',
    permissions: ['read-own'],
    scope: 'Own profile only',
  },
  manager: {
    name: 'Branch manager',
    description: 'Manage rooms, classes and schedules in assigned branches.',
    permissions: ['read'],
    scope: 'Assigned branches',
  },
  assistant: {
    name: 'Teaching assistant',
    description: 'Read assigned classes and record attendance. Grading requires explicit permission.',
    permissions: ['read'],
    scope: 'Assigned classes',
  },
  parent: {
    name: 'Parent',
    description: 'View children confirmed by an administrator.',
    permissions: ['read'],
    scope: 'Linked children',
  },
});

export function linkedStudents(user) {
  return user.role === 'parent' ? user.studentIds ?? [] : user.role === 'student' && user.studentId ? [user.studentId] : [];
}

export function classAccess(user, group, state) {
  if (!group) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'manager') return (user.branchIds ?? []).includes(group.branchId);
  if (user.role === 'teacher') return group.teacherId === user.id;
  if (user.role === 'assistant') return (user.classIds ?? []).includes(group.id);
  return (state.center?.enrollments ?? []).some(row => row.classId === group.id && linkedStudents(user).includes(row.studentId));
}

export function studentAccess(user, studentId, state) {
  if (['admin', 'teacher'].includes(user.role)) return true;
  if (['student', 'parent'].includes(user.role)) return linkedStudents(user).includes(studentId);
  return (state?.center?.enrollments ?? []).some(row => row.active && row.studentId === studentId &&
    classAccess(user, state.center.classes?.find(group => group.id === row.classId), state));
}

export function configurableStudentPermissions(role) {
  if (['manager', 'assistant'].includes(role)) return ['read', 'edit'];
  return role !== 'admin' && Object.hasOwn(ROLES, role) ? [...ROLES[role].permissions] : [];
}

export function studentPermissions(role, state) {
  if (!Object.hasOwn(ROLES, role)) return [];
  const saved = state?.studentRolePermissions?.[role];
  return role !== 'admin' && Array.isArray(saved)
    ? configurableStudentPermissions(role).filter(action => saved.includes(action))
    : [...ROLES[role].permissions];
}

export function can(user, action, studentId, state) {
  if (!user || user.status !== 'active') return false;
  const permissions = studentPermissions(user.role, state);
  if (user.role === 'student') {
    return action === 'read' && permissions.includes('read-own') && !!user.studentId && studentId === user.studentId;
  }
  return permissions.includes(action) && (!studentId || studentAccess(user, studentId, state));
}

export function publicUser(user, state) {
  const isStudent = user.role === 'student';
  const legacyStaff = ['admin', 'teacher'].includes(user.role);
  const financeRoutes = ['admin', 'manager', 'parent', 'student'].includes(user.role) ? ['/finance'] : [];
  return {
    id: user.id, username: user.username, email: user.email,
    roles: [user.role], role: user.role, studentId: user.studentId || null,
    branchIds: user.branchIds ?? [], classIds: user.classIds ?? [], studentIds: user.studentIds ?? [],
    canGrade: user.canGrade ?? false,
    status: user.status, avatar: user.avatar || '', lastLogin: user.lastLogin || '', createdAt: user.createdAt,
    permissions: {
      '/students': studentPermissions(user.role, state),
      '/center': user.role === 'admin' ? ['read', 'create', 'edit', 'delete'] : ['read'],
      '/system/user': user.role === 'admin' ? ['read', 'create', 'edit', 'delete'] : [],
    },
    dynamicRoutesList: isStudent ? ['/my-profile', '/center', '/learning-requests', '/study', '/reports', ...financeRoutes, '/profile'] : !legacyStaff ? ['/students', '/center', '/learning-requests', '/study', '/reports', ...financeRoutes, '/profile'] : [
      '/dashboard', '/students', '/center', '/learning-requests', '/study', '/reports', ...financeRoutes, '/profile', ...(user.role === 'admin' ? ['/system', '/system/user', '/system/role'] : []),
    ],
  };
}

export const classForRecord = (state, item) => (state.center?.classes ?? []).find(group => group.id === item?.classId);
export const ownsStudent = (user, studentId) => linkedStudents(user).includes(studentId);

// null means global legacy staff scope; [] means no visible student records.
export function studentListScope(user, state) {
  if (['admin', 'teacher'].includes(user.role)) return null;
  if (['parent', 'student'].includes(user.role)) return linkedStudents(user);
  const classes = new Set((state.center?.classes ?? []).filter(group => classAccess(user, group, state)).map(group => group.id));
  return [...new Set((state.center?.enrollments ?? []).filter(row => row.active && classes.has(row.classId)).map(row => row.studentId))];
}
