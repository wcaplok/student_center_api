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
    description: 'Read assigned classes and record their attendance.',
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
  return (state.center?.enrollments ?? []).some(row => row.active && row.classId === group.id && linkedStudents(user).includes(row.studentId));
}

export function studentAccess(user, studentId, state) {
  if (['admin', 'teacher'].includes(user.role)) return true;
  if (['student', 'parent'].includes(user.role)) return linkedStudents(user).includes(studentId);
  return (state?.center?.enrollments ?? []).some(row => row.active && row.studentId === studentId &&
    classAccess(user, state.center.classes?.find(group => group.id === row.classId), state));
}

export function can(user, action, studentId, state) {
  if (!user || user.status !== 'active') return false;
  if (user.role === 'student') return action === 'read' && !!user.studentId && studentId === user.studentId;
  if (['manager', 'assistant', 'parent'].includes(user.role)) return action === 'read' && (!studentId || studentAccess(user, studentId, state));
  return ROLES[user.role]?.permissions.includes(action) ?? false;
}

export function publicUser(user) {
  const isStudent = user.role === 'student';
  const legacyStaff = ['admin', 'teacher'].includes(user.role);
  return {
    id: user.id, username: user.username, email: user.email,
    roles: [user.role], role: user.role, studentId: user.studentId || null,
    branchIds: user.branchIds ?? [], classIds: user.classIds ?? [], studentIds: user.studentIds ?? [],
    status: user.status, avatar: user.avatar || '', lastLogin: user.lastLogin || '', createdAt: user.createdAt,
    permissions: {
      '/students': [...(ROLES[user.role]?.permissions || [])],
      '/center': user.role === 'admin' ? ['read', 'create', 'edit', 'delete'] : ['read'],
      '/system/user': user.role === 'admin' ? ['read', 'create', 'edit', 'delete'] : [],
    },
    dynamicRoutesList: isStudent ? ['/my-profile', '/center', '/profile'] : !legacyStaff ? ['/students', '/center', '/profile'] : [
      '/dashboard', '/students', '/center', '/profile', ...(user.role === 'admin' ? ['/system', '/system/user', '/system/role'] : []),
    ],
  };
}
