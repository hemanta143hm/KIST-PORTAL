/**
 * KIST Digital College Portal - API Client
 * Centralizes all network communication with backend
 * Supports GET, POST, PUT, DELETE, and offline/mock fallback for standalone environments
 */

const API_CONFIG = {
  // Website: set KIST_API_BASE_URL at Pages build time (or use same-origin Worker routing).
  // Android: MainActivity exposes the Gradle-configured KIST_WORKER_API_URL bridge.
  baseUrl: (() => {
    try {
      const nativeUrl = window.KistNativeConfig && window.KistNativeConfig.getApiBaseUrl
        ? window.KistNativeConfig.getApiBaseUrl() : '';
      if (nativeUrl && nativeUrl.trim()) return nativeUrl.trim().replace(/\/$/, '');
    } catch (e) {}
    try {
      if (window.KIST_API_BASE_URL && window.KIST_API_BASE_URL.trim()) return window.KIST_API_BASE_URL.trim().replace(/\/$/, '');
    } catch (e) {}
    try {
      if (typeof localStorage !== 'undefined') {
        const customUrl = localStorage.getItem('kist_api_base_url');
        if (customUrl && customUrl.trim()) return customUrl.trim().replace(/\/$/, '');
      }
    } catch (e) {}
    // Never assume the Pages/WebView origin is also the Worker API host.
    // A missing API URL must fail closed instead of sending credentials to the wrong origin.
    return '';
  })(),
  tokenKey: 'kist_portal_token',
  userKey: 'kist_portal_user',
};

// Seed user definitions for profile reference (passwords are strictly managed on server)
const OFFLINE_SEED_USERS = [
  {
    id: 'usr_owner_001',
    userId: 'KIST-OWN-001',
    name: 'Hemanta Malik',
    email: 'malikhemanta297@gmail.com',
    role: 'OWNER',
    status: 'ACTIVE',
    profilePhoto: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lastLogin: null,
  },
  {
    id: 'usr_teacher_001',
    userId: 'KIST-TCH-001',
    name: 'Prof. Ramesh Mohanty',
    email: 'teacher@kist.ac.in',
    role: 'TEACHER',
    status: 'ACTIVE',
    profilePhoto: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lastLogin: null,
  },
  {
    id: 'usr_student_001',
    userId: 'KIST-STU-001',
    name: 'Aakash Panda',
    email: 'student@kist.ac.in',
    role: 'STUDENT',
    status: 'ACTIVE',
    profilePhoto: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lastLogin: null,
  },
];

const api = {
  /**
   * Get the stored authorization token with multi-key backward compatibility
   */
  getToken() {
    try {
      return (
        localStorage.getItem(API_CONFIG.tokenKey) ||
        localStorage.getItem('token') ||
        localStorage.getItem('kist_token') ||
        localStorage.getItem('jwt') ||
        null
      );
    } catch (e) {
      return null;
    }
  },

  /**
   * Set the authorization token across all supported keys
   */
  setToken(token) {
    try {
      if (token) {
        localStorage.setItem(API_CONFIG.tokenKey, token);
        localStorage.setItem('token', token);
        localStorage.setItem('kist_token', token);
        localStorage.setItem('jwt', token);
      } else {
        localStorage.removeItem(API_CONFIG.tokenKey);
        localStorage.removeItem('token');
        localStorage.removeItem('kist_token');
        localStorage.removeItem('jwt');
      }
    } catch (e) {}
  },

  /**
   * Generic request method handling authorization, JSON parsing, and errors
   */
  async request(endpoint, options = {}) {
    const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    if (!endpoint.startsWith('http') && !API_CONFIG.baseUrl) {
      const configError = new Error('KIST Worker API URL is not configured. Set KIST_API_BASE_URL for Pages or KIST_WORKER_API_URL when building Android.');
      configError.status = 503;
      throw configError;
    }
    const url = endpoint.startsWith('http') ? endpoint : new URL(cleanEndpoint, `${API_CONFIG.baseUrl}/`).toString();
    const token = this.getToken();

    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
    const headers = { Accept: 'application/json', ...options.headers };
    // Let the browser set the multipart boundary for FormData.
    if (isFormData) {
      Object.keys(headers).forEach(key => { if (key.toLowerCase() === 'content-type') delete headers[key]; });
    } else if (options.body !== undefined && options.body !== null &&
               !Object.keys(headers).some(key => key.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }

    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    // Configure safe request timeout for Worker/API requests
    let timeoutId = null;
    let requestSignal = options.signal;
    if (!requestSignal && typeof AbortController !== 'undefined') {
      const controller = new AbortController();
      requestSignal = controller.signal;
      timeoutId = setTimeout(() => controller.abort(), isFormData ? 120000 : 45000);
    }

    try {
      const response = await fetch(url, {
        ...options,
        headers,
        signal: requestSignal,
      });

      if (timeoutId) clearTimeout(timeoutId);

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const error = new Error(data.message || `Request failed with status ${response.status}`);
        error.status = response.status;
        error.data = data;
        throw error;
      }

      return data;
    } catch (networkError) {
      if (timeoutId) clearTimeout(timeoutId);
      const allowOfflineDemo = typeof window !== 'undefined' && window.KIST_ALLOW_OFFLINE_DEMO === true;

      if (networkError.name === 'AbortError') {
        const timeoutErr = new Error('The API request timed out. Please check your connection and retry.');
        timeoutErr.status = 504;
        throw timeoutErr;
      }
      // If server is unreachable (e.g. static file browsing or offline emulator),
      // provide seamless client-side verification for Phase 1 demo
      if (
        allowOfflineDemo &&
        endpoint === '/api/auth/login' &&
        (networkError.name === 'TypeError' || networkError.message.includes('fetch') || networkError.message.includes('NetworkError'))
      ) {
        console.warn('[API] Backend server is unreachable. Evaluating via offline credentials fallback...');
        const payload = JSON.parse(options.body || '{}');
        return this.mockLogin(payload);
      }

      if (
        allowOfflineDemo &&
        endpoint === '/api/auth/me' &&
        (networkError.name === 'TypeError' || networkError.message.includes('fetch'))
      ) {
        const cachedUser = localStorage.getItem(API_CONFIG.userKey);
        if (cachedUser) {
          try {
            const parsedUser = JSON.parse(cachedUser);
            if (parsedUser && typeof parsedUser === 'object' && !Array.isArray(parsedUser)) {
              return { success: true, user: parsedUser };
            }
          } catch (cacheError) {
            console.warn('[API] Ignoring invalid cached user data.');
          }
        }
      }

      // Handle Student API endpoints fallback for static / offline preview
      if (
        allowOfflineDemo &&
        endpoint.startsWith('/api/students') &&
        (networkError.name === 'TypeError' || networkError.message.includes('fetch') || networkError.message.includes('NetworkError'))
      ) {
        console.warn(`[API] Server offline. Handling '${endpoint}' via client-side storage...`);
        return this.mockStudentApi(endpoint, options);
      }

      // Handle Academic API endpoints fallback for static / offline preview (Phase 4)
      if (
        allowOfflineDemo &&
        (endpoint.startsWith('/api/programs') || endpoint.startsWith('/api/departments') || endpoint.startsWith('/api/branches')) &&
        (networkError.name === 'TypeError' || networkError.message.includes('fetch') || networkError.message.includes('NetworkError'))
      ) {
        console.warn(`[API] Server offline. Handling '${endpoint}' via academic client-side storage...`);
        return this.mockAcademicApi(endpoint, options);
      }

      // Handle Phase 7 Teaching Assignments & Faculty Portal endpoints fallback
      if (
        allowOfflineDemo &&
        (endpoint.startsWith('/api/teaching-assignments') ||
          endpoint.startsWith('/api/faculty') ||
          endpoint.startsWith('/api/subjects') ||
          endpoint.startsWith('/api/academic-years') ||
          endpoint.startsWith('/api/auth/change-password')) &&
        (networkError.name === 'TypeError' || networkError.message.includes('fetch') || networkError.message.includes('NetworkError'))
      ) {
        console.warn(`[API] Server offline. Handling '${endpoint}' via Phase 7 client-side fallback...`);
        return this.mockPhase7Api(endpoint, options);
      }

      // Handle Phase 8 Syllabus & Study Materials endpoints fallback
      if (
        allowOfflineDemo &&
        (endpoint.startsWith('/api/syllabus') ||
          endpoint.startsWith('/api/syllabi') ||
          endpoint.startsWith('/api/study-materials') ||
          endpoint === '/api/students/me/materials' ||
          endpoint === '/api/students/me/syllabus' ||
          endpoint === '/api/faculty/me/materials' ||
          endpoint === '/api/faculty/me/syllabus') &&
        (networkError.name === 'TypeError' || networkError.message.includes('fetch') || networkError.message.includes('NetworkError'))
      ) {
        console.warn(`[API] Server offline. Handling '${endpoint}' via Phase 8 client-side fallback...`);
        return this.mockPhase8Api(endpoint, options);
      }


      throw networkError;
    }
  },

  /**
   * Offline / Client-Side Student Mock Storage
   */
  getStoredStudents() {
    try {
      const data = localStorage.getItem('kist_students_store');
      if (data) return JSON.parse(data);
    } catch (e) {}
    // Initial sample student so table is never empty on first load
    const initial = [
      {
        _id: 'stu_initial_001',
        userId: 'KISTSTU00001',
        studentId: 'KISTSTU00001',
        admissionNumber: 'ADM-2024-001',
        universityRegistrationNumber: '2401201001',
        rollNumber: '24CSE001',
        name: 'Aakash Panda',
        email: 'student@kist.ac.in',
        phone: '9876543210',
        program: 'B.Tech',
        branch: 'Computer Science and Engineering',
        department: 'Department of Computer Science & Engineering',
        university: 'Biju Patnaik University of Technology (BPUT)',
        admissionYear: 2024,
        batch: '2024-2028',
        currentYear: 1,
        currentSemester: 1,
        section: 'A',
        studentStatus: 'ACTIVE',
        status: 'ACTIVE',
        city: 'Bhubaneswar',
        state: 'Odisha',
        fatherName: 'Bijay Panda',
        createdAt: '2026-01-10T10:00:00.000Z',
      },
    ];
    localStorage.setItem('kist_students_store', JSON.stringify(initial));
    return initial;
  },

  saveStoredStudents(students) {
    localStorage.setItem('kist_students_store', JSON.stringify(students));
  },

  mockStudentApi(endpoint, options = {}) {
    const students = this.getStoredStudents();
    const method = (options.method || 'GET').toUpperCase();
    const body = options.body ? JSON.parse(options.body) : {};

    // 1. Stats endpoint
    if (endpoint === '/api/students/stats') {
      const active = students.filter((s) => s.status === 'ACTIVE').length;
      const inactive = students.filter((s) => s.status === 'INACTIVE').length;
      const suspended = students.filter((s) => s.status === 'SUSPENDED').length;
      const graduated = students.filter((s) => s.status === 'GRADUATED').length;
      return {
        success: true,
        stats: {
          total: students.length,
          active,
          inactive,
          suspended,
          graduated,
        },
      };
    }

    // 2. Student Self-Profile
    if (endpoint === '/api/students/me') {
      const userStr = localStorage.getItem(API_CONFIG.userKey);
      const user = userStr ? JSON.parse(userStr) : null;
      const student = user
        ? students.find((s) => s.userId === user.userId || s.email === user.email) || students[0]
        : students[0];
      return { success: true, student };
    }
    // Password reset must always be handled by the authenticated server.
    if (endpoint.includes('/reset-password') && method === 'POST') {
      throw new Error('Password reset requires an active server connection. No demo password was generated.');
    }


    // 4. Update Status (PATCH)
    if (endpoint.includes('/status') && method === 'PATCH') {
      const id = endpoint.split('/')[3];
      const student = students.find((s) => s._id === id || s.studentId === id || s.userId === id);
      if (!student) throw new Error('Student not found');
      student.status = body.status;
      student.studentStatus = body.status;
      this.saveStoredStudents(students);
      return {
        success: true,
        message: `Student status updated to ${body.status}.`,
        student,
      };
    }

    // 5. Single Student by ID (GET or PUT)
    const singleMatch = endpoint.match(/^\/api\/students\/([^\/?#]+)$/);
    if (singleMatch && singleMatch[1] !== 'stats' && singleMatch[1] !== 'me') {
      const id = singleMatch[1];
      const studentIndex = students.findIndex((s) => s._id === id || s.studentId === id || s.userId === id);

      if (method === 'GET') {
        if (studentIndex === -1) throw new Error('Student not found');
        return { success: true, student: students[studentIndex] };
      }

      if (method === 'PUT') {
        if (studentIndex === -1) throw new Error('Student not found');
        const updated = { ...students[studentIndex], ...body, updatedAt: new Date().toISOString() };
        students[studentIndex] = updated;
        this.saveStoredStudents(students);
        return { success: true, message: 'Student updated successfully', student: updated };
      }
    }

    // 6. Create Student (POST /api/students)
    if (endpoint.startsWith('/api/students') && method === 'POST') {
      const email = (body.email || '').toLowerCase().trim();
      if (students.some((s) => s.email.toLowerCase() === email)) {
        const err = new Error('An account with this email already exists.');
        err.status = 400;
        throw err;
      }

      const count = students.length + 1;
      const studentId = body.studentId || `KISTSTU${String(count).padStart(5, '0')}`;
      const tempPass = body.password || `Kist@${Math.floor(100000 + Math.random() * 900000)}`;

      const sem = parseInt(body.currentSemester, 10) || 1;
      const year = Math.ceil(sem / 2);

      const newStudent = {
        _id: `stu_${Date.now()}`,
        userId: studentId,
        studentId: studentId,
        ...body,
        currentSemester: sem,
        currentYear: body.currentYear || year,
        status: body.status || 'ACTIVE',
        studentStatus: body.status || 'ACTIVE',
        createdAt: new Date().toISOString(),
      };

      students.unshift(newStudent);
      this.saveStoredStudents(students);

      // Also register in OFFLINE_SEED_USERS for login test
      OFFLINE_SEED_USERS.push({
        id: newStudent._id,
        userId: newStudent.studentId,
        name: newStudent.name,
        email: newStudent.email,
        password: tempPass,
        role: 'STUDENT',
        status: newStudent.status,
      });

      return {
        success: true,
        message: 'Student admitted and account created successfully.',
        student: newStudent,
        account: {
          userId: newStudent.userId,
          studentId: newStudent.studentId,
          email: newStudent.email,
          temporaryPassword: tempPass,
        },
      };
    }

    // 7. List Students (GET /api/students?...)
    if (endpoint.startsWith('/api/students') && method === 'GET') {
      const url = new URL(endpoint, 'https://kist.local.invalid');
      const search = (url.searchParams.get('search') || '').toLowerCase();
      const branch = (url.searchParams.get('branch') || '').toLowerCase();
      const semester = url.searchParams.get('semester');
      const status = (url.searchParams.get('status') || '').toUpperCase();
      const page = parseInt(url.searchParams.get('page'), 10) || 1;
      const limit = parseInt(url.searchParams.get('limit'), 10) || 10;

      let filtered = students.filter((s) => {
        if (search) {
          const match =
            (s.name && s.name.toLowerCase().includes(search)) ||
            (s.studentId && s.studentId.toLowerCase().includes(search)) ||
            (s.email && s.email.toLowerCase().includes(search)) ||
            (s.rollNumber && s.rollNumber.toLowerCase().includes(search));
          if (!match) return false;
        }
        if (branch && s.branch && !s.branch.toLowerCase().includes(branch)) return false;
        if (semester && s.currentSemester != semester) return false;
        if (status && s.status !== status) return false;
        return true;
      });

      const total = filtered.length;
      const totalPages = Math.ceil(total / limit) || 1;
      const paged = filtered.slice((page - 1) * limit, page * limit);

      return {
        success: true,
        count: paged.length,
        total,
        totalPages,
        currentPage: page,
        students: paged,
      };
    }

    return { success: true };
  },

  /**
   * Offline / Client-Side Academic Mock Storage (Phase 4)
   */
  getStoredPrograms() {
    try {
      const data = localStorage.getItem('kist_academic_programs');
      if (data) return JSON.parse(data);
    } catch (e) {}
    const initial = [
      {
        _id: 'prog_btech_001',
        programId: 'PROG-BTECH',
        name: 'Bachelor of Technology',
        shortName: 'B.Tech',
        level: 'UNDERGRADUATE',
        durationYears: 4,
        totalSemesters: 8,
        university: 'Biju Patnaik University of Technology (BPUT)',
        description: 'Four-year undergraduate engineering degree affiliated with BPUT Odisha.',
        status: 'ACTIVE',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    localStorage.setItem('kist_academic_programs', JSON.stringify(initial));
    return initial;
  },

  saveStoredPrograms(programs) {
    localStorage.setItem('kist_academic_programs', JSON.stringify(programs));
  },

  getStoredDepartments() {
    try {
      const data = localStorage.getItem('kist_academic_departments');
      if (data) return JSON.parse(data);
    } catch (e) {}
    const initial = [
      {
        _id: 'dept_cse_001',
        departmentId: 'DEPT-CSE',
        name: 'Department of Computer Science & Engineering',
        shortName: 'CSE',
        description: 'Department responsible for computing and software engineering.',
        programIds: ['prog_btech_001'],
        status: 'ACTIVE',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        _id: 'dept_etc_001',
        departmentId: 'DEPT-ETC',
        name: 'Department of Electronics & Telecommunication',
        shortName: 'ETC',
        description: 'Department of electronics and communication systems.',
        programIds: ['prog_btech_001'],
        status: 'ACTIVE',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        _id: 'dept_ee_001',
        departmentId: 'DEPT-EE',
        name: 'Department of Electrical Engineering',
        shortName: 'EE',
        description: 'Department covering electrical circuits and power systems.',
        programIds: ['prog_btech_001'],
        status: 'ACTIVE',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        _id: 'dept_me_001',
        departmentId: 'DEPT-ME',
        name: 'Department of Mechanical Engineering',
        shortName: 'ME',
        description: 'Department of mechanical engineering and robotics.',
        programIds: ['prog_btech_001'],
        status: 'ACTIVE',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        _id: 'dept_ce_001',
        departmentId: 'DEPT-CE',
        name: 'Department of Civil Engineering',
        shortName: 'CE',
        description: 'Department of structural engineering and infrastructure.',
        programIds: ['prog_btech_001'],
        status: 'ACTIVE',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        _id: 'dept_bsh_001',
        departmentId: 'DEPT-BSH',
        name: 'Department of Basic Science and Humanities',
        shortName: 'BSH',
        description: 'Department of foundational mathematics, physics, and chemistry.',
        programIds: ['prog_btech_001'],
        status: 'ACTIVE',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    localStorage.setItem('kist_academic_departments', JSON.stringify(initial));
    return initial;
  },

  saveStoredDepartments(departments) {
    localStorage.setItem('kist_academic_departments', JSON.stringify(departments));
  },

  getStoredBranches() {
    try {
      const data = localStorage.getItem('kist_academic_branches');
      if (data) return JSON.parse(data);
    } catch (e) {}
    const initial = [
      {
        _id: 'br_cse_001',
        branchId: 'BR-CSE',
        name: 'Computer Science and Engineering',
        shortName: 'CSE',
        code: 'CSE',
        programId: { _id: 'prog_btech_001', name: 'Bachelor of Technology', shortName: 'B.Tech', programId: 'PROG-BTECH' },
        departmentId: { _id: 'dept_cse_001', name: 'Department of Computer Science & Engineering', shortName: 'CSE', departmentId: 'DEPT-CSE' },
        description: 'Core B.Tech in CSE.',
        status: 'ACTIVE',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        _id: 'br_etc_001',
        branchId: 'BR-ETC',
        name: 'Electronics & Telecommunication Engineering',
        shortName: 'ETC',
        code: 'ETC',
        programId: { _id: 'prog_btech_001', name: 'Bachelor of Technology', shortName: 'B.Tech', programId: 'PROG-BTECH' },
        departmentId: { _id: 'dept_etc_001', name: 'Department of Electronics & Telecommunication', shortName: 'ETC', departmentId: 'DEPT-ETC' },
        description: 'B.Tech in ETC.',
        status: 'ACTIVE',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        _id: 'br_ee_001',
        branchId: 'BR-EE',
        name: 'Electrical Engineering',
        shortName: 'EE',
        code: 'EE',
        programId: { _id: 'prog_btech_001', name: 'Bachelor of Technology', shortName: 'B.Tech', programId: 'PROG-BTECH' },
        departmentId: { _id: 'dept_ee_001', name: 'Department of Electrical Engineering', shortName: 'EE', departmentId: 'DEPT-EE' },
        description: 'B.Tech in EE.',
        status: 'ACTIVE',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        _id: 'br_me_001',
        branchId: 'BR-ME',
        name: 'Mechanical Engineering',
        shortName: 'ME',
        code: 'ME',
        programId: { _id: 'prog_btech_001', name: 'Bachelor of Technology', shortName: 'B.Tech', programId: 'PROG-BTECH' },
        departmentId: { _id: 'dept_me_001', name: 'Department of Mechanical Engineering', shortName: 'ME', departmentId: 'DEPT-ME' },
        description: 'B.Tech in ME.',
        status: 'ACTIVE',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        _id: 'br_ce_001',
        branchId: 'BR-CE',
        name: 'Civil Engineering',
        shortName: 'CE',
        code: 'CE',
        programId: { _id: 'prog_btech_001', name: 'Bachelor of Technology', shortName: 'B.Tech', programId: 'PROG-BTECH' },
        departmentId: { _id: 'dept_ce_001', name: 'Department of Civil Engineering', shortName: 'CE', departmentId: 'DEPT-CE' },
        description: 'B.Tech in CE.',
        status: 'ACTIVE',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        _id: 'br_aiml_001',
        branchId: 'BR-AIML',
        name: 'Artificial Intelligence & Machine Learning',
        shortName: 'AI & ML',
        code: 'AIML',
        programId: { _id: 'prog_btech_001', name: 'Bachelor of Technology', shortName: 'B.Tech', programId: 'PROG-BTECH' },
        departmentId: { _id: 'dept_cse_001', name: 'Department of Computer Science & Engineering', shortName: 'CSE', departmentId: 'DEPT-CSE' },
        description: 'Specialized B.Tech in AI & ML.',
        status: 'ACTIVE',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    localStorage.setItem('kist_academic_branches', JSON.stringify(initial));
    return initial;
  },

  saveStoredBranches(branches) {
    localStorage.setItem('kist_academic_branches', JSON.stringify(branches));
  },

  mockAcademicApi(endpoint, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const body = options.body ? JSON.parse(options.body) : {};

    // 1. PROGRAMS
    if (endpoint.startsWith('/api/programs')) {
      const programs = this.getStoredPrograms();

      if (endpoint === '/api/programs/stats') {
        return {
          success: true,
          stats: {
            total: programs.length,
            active: programs.filter((p) => p.status === 'ACTIVE').length,
            inactive: programs.filter((p) => p.status === 'INACTIVE').length,
          },
        };
      }

      if (endpoint.includes('/status') && method === 'PATCH') {
        const id = endpoint.split('/')[3];
        const prog = programs.find((p) => p._id === id || p.programId === id);
        if (!prog) throw new Error('Program not found');
        prog.status = body.status;
        this.saveStoredPrograms(programs);
        return { success: true, message: `Program status changed to ${body.status}`, program: prog };
      }

      const singleMatch = endpoint.match(/^\/api\/programs\/([^\/?#]+)$/);
      if (singleMatch && singleMatch[1] !== 'stats') {
        const id = singleMatch[1];
        const progIdx = programs.findIndex((p) => p._id === id || p.programId === id);
        if (method === 'GET') {
          if (progIdx === -1) throw new Error('Program not found');
          return { success: true, program: programs[progIdx] };
        }
        if (method === 'PUT') {
          if (progIdx === -1) throw new Error('Program not found');
          programs[progIdx] = { ...programs[progIdx], ...body, updatedAt: new Date().toISOString() };
          this.saveStoredPrograms(programs);
          return { success: true, message: 'Program updated successfully', program: programs[progIdx] };
        }
      }

      if (method === 'POST') {
        const newProg = {
          _id: `prog_${Date.now()}`,
          programId: body.programId || `PROG-${(body.shortName || 'NEW').toUpperCase()}`,
          ...body,
          status: body.status || 'ACTIVE',
          createdAt: new Date().toISOString(),
        };
        programs.unshift(newProg);
        this.saveStoredPrograms(programs);
        return { success: true, message: `Program created successfully`, program: newProg };
      }

      // List programs with optional filtering
      const url = new URL(endpoint, 'https://kist.local.invalid');
      const statusParam = url.searchParams.get('status');
      let filtered = [...programs];
      if (statusParam) {
        filtered = filtered.filter((p) => p.status === statusParam.toUpperCase());
      }
      return { success: true, count: filtered.length, total: filtered.length, programs: filtered };
    }

    // 2. DEPARTMENTS
    if (endpoint.startsWith('/api/departments')) {
      const departments = this.getStoredDepartments();

      if (endpoint === '/api/departments/stats') {
        return {
          success: true,
          stats: {
            total: departments.length,
            active: departments.filter((d) => d.status === 'ACTIVE').length,
            inactive: departments.filter((d) => d.status === 'INACTIVE').length,
          },
        };
      }

      if (endpoint.includes('/status') && method === 'PATCH') {
        const id = endpoint.split('/')[3];
        const dept = departments.find((d) => d._id === id || d.departmentId === id);
        if (!dept) throw new Error('Department not found');
        dept.status = body.status;
        this.saveStoredDepartments(departments);
        return { success: true, message: `Department status changed to ${body.status}`, department: dept };
      }

      const singleMatch = endpoint.match(/^\/api\/departments\/([^\/?#]+)$/);
      if (singleMatch && singleMatch[1] !== 'stats') {
        const id = singleMatch[1];
        const deptIdx = departments.findIndex((d) => d._id === id || d.departmentId === id);
        if (method === 'GET') {
          if (deptIdx === -1) throw new Error('Department not found');
          return { success: true, department: departments[deptIdx] };
        }
        if (method === 'PUT') {
          if (deptIdx === -1) throw new Error('Department not found');
          departments[deptIdx] = { ...departments[deptIdx], ...body, updatedAt: new Date().toISOString() };
          this.saveStoredDepartments(departments);
          return { success: true, message: 'Department updated successfully', department: departments[deptIdx] };
        }
      }

      if (method === 'POST') {
        const newDept = {
          _id: `dept_${Date.now()}`,
          departmentId: body.departmentId || `DEPT-${(body.shortName || 'NEW').toUpperCase()}`,
          ...body,
          status: body.status || 'ACTIVE',
          createdAt: new Date().toISOString(),
        };
        departments.unshift(newDept);
        this.saveStoredDepartments(departments);
        return { success: true, message: `Department created successfully`, department: newDept };
      }

      const url = new URL(endpoint, 'https://kist.local.invalid');
      const statusParam = url.searchParams.get('status');
      let filtered = [...departments];
      if (statusParam) {
        filtered = filtered.filter((d) => d.status === statusParam.toUpperCase());
      }
      return { success: true, count: filtered.length, total: filtered.length, departments: filtered };
    }

    // 3. BRANCHES
    if (endpoint.startsWith('/api/branches')) {
      const branches = this.getStoredBranches();

      if (endpoint === '/api/branches/stats') {
        return {
          success: true,
          stats: {
            total: branches.length,
            active: branches.filter((b) => b.status === 'ACTIVE').length,
            inactive: branches.filter((b) => b.status === 'INACTIVE').length,
          },
        };
      }

      if (endpoint.includes('/status') && method === 'PATCH') {
        const id = endpoint.split('/')[3];
        const branch = branches.find((b) => b._id === id || b.branchId === id);
        if (!branch) throw new Error('Branch not found');
        branch.status = body.status;
        this.saveStoredBranches(branches);
        return { success: true, message: `Branch status changed to ${body.status}`, branch };
      }

      const singleMatch = endpoint.match(/^\/api\/branches\/([^\/?#]+)$/);
      if (singleMatch && singleMatch[1] !== 'stats') {
        const id = singleMatch[1];
        const branchIdx = branches.findIndex((b) => b._id === id || b.branchId === id);
        if (method === 'GET') {
          if (branchIdx === -1) throw new Error('Branch not found');
          return { success: true, branch: branches[branchIdx] };
        }
        if (method === 'PUT') {
          if (branchIdx === -1) throw new Error('Branch not found');
          branches[branchIdx] = { ...branches[branchIdx], ...body, updatedAt: new Date().toISOString() };
          this.saveStoredBranches(branches);
          return { success: true, message: 'Branch updated successfully', branch: branches[branchIdx] };
        }
      }

      if (method === 'POST') {
        const programs = this.getStoredPrograms();
        const departments = this.getStoredDepartments();
        const prog = programs.find((p) => p._id === body.programId || p.programId === body.programId) || programs[0];
        const dept = departments.find((d) => d._id === body.departmentId || d.departmentId === body.departmentId) || departments[0];

        const newBranch = {
          _id: `br_${Date.now()}`,
          branchId: body.branchId || `BR-${(body.code || 'NEW').toUpperCase()}`,
          name: body.name,
          shortName: body.shortName,
          code: (body.code || '').toUpperCase(),
          programId: prog,
          departmentId: dept,
          description: body.description || '',
          status: body.status || 'ACTIVE',
          createdAt: new Date().toISOString(),
        };
        branches.unshift(newBranch);
        this.saveStoredBranches(branches);
        return { success: true, message: `Branch created successfully`, branch: newBranch };
      }

      const url = new URL(endpoint, 'https://kist.local.invalid');
      const statusParam = url.searchParams.get('status');
      const programIdParam = url.searchParams.get('programId');
      let filtered = [...branches];
      if (statusParam) {
        filtered = filtered.filter((b) => b.status === statusParam.toUpperCase());
      }
      if (programIdParam) {
        filtered = filtered.filter(
          (b) =>
            (b.programId && (b.programId._id === programIdParam || b.programId.programId === programIdParam || b.programId.shortName === programIdParam)) ||
            b.programId === programIdParam
        );
      }
      return { success: true, count: filtered.length, total: filtered.length, branches: filtered };
    }

    return { success: true };
  },

  /**
   * Phase 7: Teaching Assignments & Faculty Offline Storage
   */
  getStoredFaculty() {
    try {
      const data = localStorage.getItem('kist_faculty_store');
      if (data) return JSON.parse(data);
    } catch (e) {}

    const initial = [
      {
        _id: 'fac_001',
        facultyId: 'KIST-FAC-CSE-001',
        userId: 'KIST-TCH-001',
        name: 'Prof. Ramesh Mohanty',
        email: 'teacher@kist.ac.in',
        phone: '+91 98610 23456',
        designation: 'Associate Professor & HOD',
        department: 'Department of Computer Science & Engineering',
        branch: 'Computer Science and Engineering',
        qualification: 'M.Tech, Ph.D in Computer Science',
        specialization: 'Distributed Systems & Cloud Computing',
        experience: '14 Years',
        joiningDate: '2015-07-15',
        status: 'ACTIVE',
        bloodGroup: 'O+',
        gender: 'Male',
        address: 'Plot No. 142, KIST Faculty Enclave, Jatni, Bhubaneswar, Odisha - 752050',
        emergencyContact: '+91 94370 12345',
        bio: 'Dedicated educator and researcher at KIST Bhubaneswar with expertise in algorithms and operating systems.',
      },
      {
        _id: 'fac_002',
        facultyId: 'KIST-FAC-CSE-002',
        userId: 'KIST-TCH-002',
        name: 'Dr. Sunita Tripathy',
        email: 'sunita.tripathy@kist.ac.in',
        phone: '+91 94371 88990',
        designation: 'Assistant Professor',
        department: 'Department of Computer Science & Engineering',
        branch: 'Computer Science and Engineering',
        qualification: 'Ph.D in AI & Data Science',
        specialization: 'Machine Learning & Database Systems',
        experience: '8 Years',
        joiningDate: '2019-08-01',
        status: 'ACTIVE',
        bloodGroup: 'B+',
        gender: 'Female',
        address: 'Bhubaneswar, Odisha',
        emergencyContact: '+91 94371 00000',
        bio: 'Faculty researcher focusing on practical database architectures and data mining.',
      },
      {
        _id: 'fac_003',
        facultyId: 'KIST-FAC-ETC-001',
        userId: 'KIST-TCH-003',
        name: 'Prof. Debasish Rout',
        email: 'debasish.rout@kist.ac.in',
        phone: '+91 98612 34567',
        designation: 'Associate Professor',
        department: 'Department of Electronics & Telecommunication',
        branch: 'Electronics & Telecommunication Engineering',
        qualification: 'M.Tech in VLSI Design',
        specialization: 'Embedded Systems & Signal Processing',
        experience: '12 Years',
        joiningDate: '2016-01-10',
        status: 'ACTIVE',
        bloodGroup: 'A+',
        gender: 'Male',
        address: 'Cuttack, Odisha',
        emergencyContact: '+91 98612 00000',
        bio: 'Expert in communication systems, IoT platforms, and embedded controllers.',
      },
    ];
    localStorage.setItem('kist_faculty_store', JSON.stringify(initial));
    return initial;
  },

  saveStoredFaculty(faculty) {
    localStorage.setItem('kist_faculty_store', JSON.stringify(faculty));
  },

  getStoredPhase7Subjects() {
    return [
      { _id: 'subj_001', code: 'CS501', name: 'Database Management Systems', credits: 4, type: 'THEORY', branch: 'Computer Science and Engineering', semester: 5, status: 'ACTIVE' },
      { _id: 'subj_002', code: 'CS502', name: 'Operating Systems & Architecture', credits: 4, type: 'THEORY', branch: 'Computer Science and Engineering', semester: 5, status: 'ACTIVE' },
      { _id: 'subj_003', code: 'CS591', name: 'DBMS & SQL Laboratory', credits: 2, type: 'LAB', branch: 'Computer Science and Engineering', semester: 5, status: 'ACTIVE' },
      { _id: 'subj_004', code: 'CS503', name: 'Formal Languages and Automata Theory', credits: 3, type: 'THEORY', branch: 'Computer Science and Engineering', semester: 5, status: 'ACTIVE' },
      { _id: 'subj_005', code: 'ETC301', name: 'Signals & Systems', credits: 4, type: 'THEORY', branch: 'Electronics & Telecommunication Engineering', semester: 3, status: 'ACTIVE' },
      { _id: 'subj_006', code: 'CS301', name: 'Data Structures and Algorithms', credits: 4, type: 'THEORY', branch: 'Computer Science and Engineering', semester: 3, status: 'ACTIVE' },
    ];
  },

  getStoredPhase7AcademicYears() {
    return [
      { _id: 'ay_001', year: '2026-2027', name: '2026-2027', isCurrent: true, status: 'ACTIVE' },
      { _id: 'ay_002', year: '2025-2026', name: '2025-2026', isCurrent: false, status: 'ARCHIVED' },
    ];
  },

  getStoredTeachingAssignments() {
    try {
      const data = localStorage.getItem('kist_teaching_assignments_store');
      if (data) return JSON.parse(data);
    } catch (e) {}

    const initial = [
      {
        _id: 'ta_001',
        assignmentId: 'TA-2026-001',
        facultyId: 'fac_001',
        facultyName: 'Prof. Ramesh Mohanty',
        facultyEmail: 'teacher@kist.ac.in',
        subjectId: 'subj_001',
        subjectCode: 'CS501',
        subjectName: 'Database Management Systems',
        credits: 4,
        program: 'B.Tech',
        branch: 'Computer Science and Engineering',
        semester: 5,
        section: 'A',
        batch: 'All',
        component: 'THEORY',
        academicYear: '2026-2027',
        status: 'ACTIVE',
        notes: 'Core DBMS curriculum for Semester 5 Section A.',
        createdAt: '2026-01-15T09:00:00.000Z',
      },
      {
        _id: 'ta_002',
        assignmentId: 'TA-2026-002',
        facultyId: 'fac_001',
        facultyName: 'Prof. Ramesh Mohanty',
        facultyEmail: 'teacher@kist.ac.in',
        subjectId: 'subj_003',
        subjectCode: 'CS591',
        subjectName: 'DBMS & SQL Laboratory',
        credits: 2,
        program: 'B.Tech',
        branch: 'Computer Science and Engineering',
        semester: 5,
        section: 'A',
        batch: 'Batch 1 (Roll 1-35)',
        component: 'LAB',
        academicYear: '2026-2027',
        status: 'ACTIVE',
        notes: 'Practical database laboratory batch 1 hands-on sessions.',
        createdAt: '2026-01-15T09:30:00.000Z',
      },
      {
        _id: 'ta_003',
        assignmentId: 'TA-2026-003',
        facultyId: 'fac_001',
        facultyName: 'Prof. Ramesh Mohanty',
        facultyEmail: 'teacher@kist.ac.in',
        subjectId: 'subj_002',
        subjectCode: 'CS502',
        subjectName: 'Operating Systems & Architecture',
        credits: 4,
        program: 'B.Tech',
        branch: 'Computer Science and Engineering',
        semester: 5,
        section: 'B',
        batch: 'All',
        component: 'THEORY',
        academicYear: '2026-2027',
        status: 'ACTIVE',
        notes: 'Section B theory lectures covering OS fundamentals.',
        createdAt: '2026-01-16T10:00:00.000Z',
      },
      {
        _id: 'ta_004',
        assignmentId: 'TA-2026-004',
        facultyId: 'fac_002',
        facultyName: 'Dr. Sunita Tripathy',
        facultyEmail: 'sunita.tripathy@kist.ac.in',
        subjectId: 'subj_004',
        subjectCode: 'CS503',
        subjectName: 'Formal Languages and Automata Theory',
        credits: 3,
        program: 'B.Tech',
        branch: 'Computer Science and Engineering',
        semester: 5,
        section: 'A',
        batch: 'All',
        component: 'THEORY',
        academicYear: '2026-2027',
        status: 'ACTIVE',
        notes: 'Theory of computation & grammars.',
        createdAt: '2026-01-16T11:00:00.000Z',
      },
    ];
    localStorage.setItem('kist_teaching_assignments_store', JSON.stringify(initial));
    return initial;
  },

  saveStoredTeachingAssignments(assignments) {
    localStorage.setItem('kist_teaching_assignments_store', JSON.stringify(assignments));
  },

  mockPhase7Api(endpoint, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const body = options.body ? JSON.parse(options.body) : {};
    const facultyList = this.getStoredFaculty();
    const assignments = this.getStoredTeachingAssignments();
    const subjects = this.getStoredPhase7Subjects();
    const academicYears = this.getStoredPhase7AcademicYears();

    // 1. Password change
    if (endpoint.startsWith('/api/auth/change-password') && method === 'POST') {
      return { success: true, message: 'Password updated successfully' };
    }

    // 2. Subjects fallback
    if (endpoint.startsWith('/api/subjects')) {
      return { success: true, count: subjects.length, subjects };
    }

    // 3. Academic Years fallback
    if (endpoint.startsWith('/api/academic-years')) {
      return { success: true, count: academicYears.length, academicYears };
    }

    // 4. TEACHING ASSIGNMENTS
    if (endpoint.startsWith('/api/teaching-assignments')) {
      // 4.1 Stats
      if (endpoint === '/api/teaching-assignments/stats') {
        const active = assignments.filter((a) => a.status === 'ACTIVE');
        const facultySet = new Set(active.map((a) => a.facultyId));
        const subjectSet = new Set(active.map((a) => a.subjectId || a.subjectCode));
        const classSectionSet = new Set(active.map((a) => `${a.branch}_${a.semester}_${a.section}`));

        return {
          success: true,
          stats: {
            totalAssignments: assignments.length,
            activeAssignments: active.length,
            facultyAllocated: facultySet.size,
            subjectsCovered: subjectSet.size,
            classSectionsCovered: classSectionSet.size,
          },
        };
      }

      // 4.2 Status patch
      if (endpoint.includes('/status') && method === 'PATCH') {
        const id = endpoint.split('/')[3];
        const idx = assignments.findIndex((a) => a._id === id || a.assignmentId === id);
        if (idx === -1) throw new Error('Teaching assignment not found');
        assignments[idx].status = body.status;
        assignments[idx].updatedAt = new Date().toISOString();
        this.saveStoredTeachingAssignments(assignments);
        return { success: true, message: `Assignment status updated to ${body.status}`, assignment: assignments[idx] };
      }

      // 4.3 Single assignment GET, PUT, DELETE
      const singleMatch = endpoint.match(/^\/api\/teaching-assignments\/([^\/?#]+)$/);
      if (singleMatch && singleMatch[1] !== 'stats' && singleMatch[1] !== 'me') {
        const id = singleMatch[1];
        const idx = assignments.findIndex((a) => a._id === id || a.assignmentId === id);

        if (method === 'GET') {
          if (idx === -1) throw new Error('Assignment not found');
          return { success: true, assignment: assignments[idx] };
        }
        if (method === 'PUT') {
          if (idx === -1) throw new Error('Assignment not found');
          assignments[idx] = { ...assignments[idx], ...body, updatedAt: new Date().toISOString() };
          this.saveStoredTeachingAssignments(assignments);
          return { success: true, message: 'Assignment updated successfully', assignment: assignments[idx] };
        }
        if (method === 'DELETE') {
          if (idx === -1) throw new Error('Assignment not found');
          assignments.splice(idx, 1);
          this.saveStoredTeachingAssignments(assignments);
          return { success: true, message: 'Assignment deleted successfully' };
        }
      }

      // 4.4 Create POST
      if (method === 'POST') {
        const fac = facultyList.find((f) => f._id === body.facultyId || f.facultyId === body.facultyId) || facultyList[0];
        const sub = subjects.find((s) => s._id === body.subjectId || s.code === body.subjectId) || {
          code: body.subjectCode || 'SUBJ',
          name: body.subjectName || 'Course Subject',
          credits: body.credits || 3,
        };

        const newAssignment = {
          _id: `ta_${Date.now()}`,
          assignmentId: `TA-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`,
          facultyId: fac._id,
          facultyName: fac.name,
          facultyEmail: fac.email,
          subjectId: sub._id || 'subj_custom',
          subjectCode: body.subjectCode || sub.code,
          subjectName: body.subjectName || sub.name,
          credits: Number(body.credits || sub.credits || 3),
          program: body.program || 'B.Tech',
          branch: body.branch || fac.branch || 'Computer Science and Engineering',
          semester: Number(body.semester || 5),
          section: (body.section || 'A').toUpperCase(),
          batch: body.batch || 'All',
          component: (body.component || 'THEORY').toUpperCase(),
          academicYear: body.academicYear || '2026-2027',
          status: body.status || 'ACTIVE',
          notes: body.notes || '',
          createdAt: new Date().toISOString(),
        };

        assignments.unshift(newAssignment);
        this.saveStoredTeachingAssignments(assignments);
        return { success: true, message: 'Teaching assignment created successfully', assignment: newAssignment };
      }

      // 4.5 List assignments with filters
      const url = new URL(endpoint, 'https://kist.local.invalid');
      const search = (url.searchParams.get('search') || '').toLowerCase().trim();
      const status = url.searchParams.get('status');
      const branch = url.searchParams.get('branch');
      const semester = url.searchParams.get('semester');
      const academicYear = url.searchParams.get('academicYear');
      const facultyId = url.searchParams.get('facultyId');

      let filtered = [...assignments];
      if (status) filtered = filtered.filter((a) => a.status === status.toUpperCase());
      if (branch) filtered = filtered.filter((a) => a.branch === branch);
      if (semester) filtered = filtered.filter((a) => String(a.semester) === String(semester));
      if (academicYear) filtered = filtered.filter((a) => a.academicYear === academicYear);
      if (facultyId) filtered = filtered.filter((a) => a.facultyId === facultyId);
      if (search) {
        filtered = filtered.filter(
          (a) =>
            (a.facultyName && a.facultyName.toLowerCase().includes(search)) ||
            (a.subjectCode && a.subjectCode.toLowerCase().includes(search)) ||
            (a.subjectName && a.subjectName.toLowerCase().includes(search)) ||
            (a.assignmentId && a.assignmentId.toLowerCase().includes(search))
        );
      }

      return { success: true, count: filtered.length, assignments: filtered };
    }

    // 5. FACULTY ENDPOINTS
    if (endpoint.startsWith('/api/faculty')) {
      const userStr = localStorage.getItem(API_CONFIG.userKey);
      const user = userStr ? JSON.parse(userStr) : null;
      // Identify current faculty member
      const currentFaculty = (user && facultyList.find((f) => f.email === user.email || f.userId === user.userId)) || facultyList[0];

      // 5.1 /api/faculty/me
      if (endpoint === '/api/faculty/me') {
        if (method === 'PUT') {
          const idx = facultyList.findIndex((f) => f._id === currentFaculty._id);
          if (idx !== -1) {
            facultyList[idx] = { ...facultyList[idx], ...body, updatedAt: new Date().toISOString() };
            this.saveStoredFaculty(facultyList);
            return { success: true, message: 'Profile updated successfully', faculty: facultyList[idx] };
          }
          return { success: true, message: 'Profile updated successfully', faculty: currentFaculty };
        }

        const myAssigned = assignments.filter((a) => a.facultyId === currentFaculty._id && a.status === 'ACTIVE');
        return {
          success: true,
          faculty: currentFaculty,
          teachingSummary: {
            academicYear: '2026-2027',
            totalClasses: myAssigned.length,
            totalSubjects: new Set(myAssigned.map((a) => a.subjectCode)).size,
            totalCredits: myAssigned.reduce((acc, cur) => acc + (cur.credits || 0), 0),
          },
        };
      }

      // 5.2 /api/faculty/me/stats
      if (endpoint === '/api/faculty/me/stats') {
        const myAssigned = assignments.filter((a) => a.facultyId === currentFaculty._id && a.status === 'ACTIVE');
        const subSet = new Set(myAssigned.map((a) => a.subjectCode));
        const totalCredits = myAssigned.reduce((acc, cur) => acc + (cur.credits || 0), 0);

        return {
          success: true,
          stats: {
            totalAssignedSubjects: subSet.size,
            totalAssignedClasses: myAssigned.length,
            totalCredits,
          },
        };
      }

      // 5.3 /api/faculty/me/classes
      if (endpoint === '/api/faculty/me/classes') {
        const myAssigned = assignments.filter((a) => a.facultyId === currentFaculty._id && a.status === 'ACTIVE');
        return {
          success: true,
          count: myAssigned.length,
          classes: myAssigned,
        };
      }

      // 5.4 /api/faculty/me/subjects
      if (endpoint === '/api/faculty/me/subjects') {
        const myAssigned = assignments.filter((a) => a.facultyId === currentFaculty._id && a.status === 'ACTIVE');
        const grouped = {};
        myAssigned.forEach((a) => {
          if (!grouped[a.subjectCode]) {
            grouped[a.subjectCode] = {
              subjectId: a.subjectId,
              subjectCode: a.subjectCode,
              subjectName: a.subjectName,
              credits: a.credits,
              type: a.component,
              branch: a.branch,
              semester: a.semester,
              sections: [a.section],
              classesCount: 1,
            };
          } else {
            if (!grouped[a.subjectCode].sections.includes(a.section)) {
              grouped[a.subjectCode].sections.push(a.section);
            }
            grouped[a.subjectCode].classesCount += 1;
          }
        });
        const subjectList = Object.values(grouped);
        return {
          success: true,
          count: subjectList.length,
          subjects: subjectList,
        };
      }

      // 5.5 List all faculty (for Owner assignment dropdown)
      if (endpoint === '/api/faculty' || endpoint.startsWith('/api/faculty?')) {
        return {
          success: true,
          count: facultyList.length,
          faculty: facultyList,
        };
      }

      // 5.6 Single faculty
      const facMatch = endpoint.match(/^\/api\/faculty\/([^\/?#]+)$/);
      if (facMatch) {
        const id = facMatch[1];
        const f = facultyList.find((item) => item._id === id || item.facultyId === id);
        if (!f) throw new Error('Faculty not found');
        return { success: true, faculty: f };
      }
    }

    return { success: true };
  },

  /**
   * Offline / Client-Side Phase 8 Syllabus & Study Materials Storage & API Mock
   */
  mockPhase8Api(endpoint, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const payload = options.body ? JSON.parse(options.body) : {};

    // Initial Syllabi Storage
    let syllabi = [];
    try {
      const stored = localStorage.getItem('kist_syllabi_store');
      if (stored) syllabi = JSON.parse(stored);
    } catch (e) {}

    if (syllabi.length === 0) {
      syllabi = [
        {
          _id: 'syl_001',
          syllabusId: 'KIST-SYL-00001',
          programId: { _id: 'prog_btech', name: 'Bachelor of Technology', code: 'BTECH', shortName: 'B.Tech' },
          branchId: { _id: 'branch_cse', name: 'Computer Science and Engineering', code: 'CSE', shortName: 'CSE' },
          academicYearId: { _id: 'ay_2026_2027', name: '2026-2027', isCurrent: true, status: 'ACTIVE' },
          semesterId: { _id: 'sem_3', semesterNumber: 3 },
          subjectId: { _id: 'sub_cs301', subjectCode: 'CS301', subjectName: 'Data Structures and Algorithms', credits: 4, type: 'THEORY' },
          title: 'Data Structures & Algorithms Comprehensive Course Syllabus',
          description: 'Fundamental data structures, asymptotic notation, linear and non-linear data structures, trees, graphs, and sorting.',
          units: [
            { unitNumber: 1, title: 'Introduction & Asymptotic Analysis', description: 'Arrays, Stacks, Queues, Big-O, Omega, Theta notations', topics: ['Time complexity', 'Space complexity', 'Stack ADT', 'Queue ADT'] },
            { unitNumber: 2, title: 'Linked Lists & Linear Structures', description: 'Singly, Doubly, and Circular Linked Lists with applications', topics: ['Pointer operations', 'Polynomial representation', 'Doubly linked lists'] },
            { unitNumber: 3, title: 'Trees & Hierarchical Structures', description: 'Binary trees, BST, AVL Trees, Heaps, and B-Trees', topics: ['Tree traversals', 'Balanced search trees', 'Priority queues'] },
            { unitNumber: 4, title: 'Graphs & Graph Algorithms', description: 'Representations, BFS, DFS, MST, Shortest Path', topics: ['Dijkstra algorithm', 'Prim and Kruskal', 'Topological sort'] },
            { unitNumber: 5, title: 'Searching, Sorting & Hashing', description: 'Comparison sorts, Hash functions, collision resolution', topics: ['QuickSort', 'MergeSort', 'Hash tables', 'Open addressing'] }
          ],
          referenceBooks: [
            { title: 'Introduction to Algorithms (CLRS)', author: 'Cormen, Leiserson, Rivest, Stein', publisher: 'MIT Press', edition: '3rd' },
            { title: 'Data Structures using C', author: 'Reema Thareja', publisher: 'Oxford University Press', edition: '2nd' }
          ],
          status: 'ACTIVE',
          version: 1,
          updatedAt: new Date().toISOString()
        },
        {
          _id: 'syl_002',
          syllabusId: 'KIST-SYL-00002',
          programId: { _id: 'prog_btech', name: 'Bachelor of Technology', code: 'BTECH', shortName: 'B.Tech' },
          branchId: { _id: 'branch_cse', name: 'Computer Science and Engineering', code: 'CSE', shortName: 'CSE' },
          academicYearId: { _id: 'ay_2026_2027', name: '2026-2027', isCurrent: true, status: 'ACTIVE' },
          semesterId: { _id: 'sem_3', semesterNumber: 3 },
          subjectId: { _id: 'sub_cs302', subjectCode: 'CS302', subjectName: 'Object Oriented Programming with Java', credits: 3, type: 'THEORY' },
          title: 'Java OOP Course Syllabus & Lab Manual Reference',
          description: 'Classes, Objects, Inheritance, Polymorphism, Exception handling, Multi-threading, and Streams.',
          units: [
            { unitNumber: 1, title: 'Java Fundamentals & OOP Principles', description: 'JVM architecture, bytecode, classes, encapsulation', topics: ['Encapsulation', 'Static keyword', 'Constructors'] },
            { unitNumber: 2, title: 'Inheritance & Polymorphism', description: 'Subclassing, method overloading, overriding, abstract classes', topics: ['Interfaces', 'Dynamic binding', 'Super keyword'] },
            { unitNumber: 3, title: 'Exception Handling & I/O Streams', description: 'Try-catch blocks, custom exceptions, byte and character streams', topics: ['Checked vs unchecked', 'File I/O', 'NIO.2'] },
            { unitNumber: 4, title: 'Multithreading & Concurrency', description: 'Thread lifecycle, synchronization, lock primitives', topics: ['Runnable interface', 'Thread pools', 'Deadlock prevention'] }
          ],
          referenceBooks: [
            { title: 'Java: The Complete Reference', author: 'Herbert Schildt', publisher: 'McGraw-Hill', edition: '11th' }
          ],
          status: 'ACTIVE',
          version: 1,
          updatedAt: new Date().toISOString()
        }
      ];
      try { localStorage.setItem('kist_syllabi_store', JSON.stringify(syllabi)); } catch (e) {}
    }

    // Initial Study Materials Storage
    let materials = [];
    try {
      const stored = localStorage.getItem('kist_study_materials_store');
      if (stored) materials = JSON.parse(stored);
    } catch (e) {}

    if (materials.length === 0) {
      materials = [
        {
          _id: 'mat_001',
          materialId: 'KIST-MAT-00001',
          title: 'Unit 1: Introduction to Data Structures & Big-O Notation',
          description: 'Official comprehensive lecture notes covering asymptotic notations and arrays.',
          materialType: 'PDF',
          fileName: 'CS301_Unit1_Notes.pdf',
          fileUrl: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
          storageReference: 'kist_mat_sample_001.pdf',
          fileSize: 2450000,
          mimeType: 'application/pdf',
          programId: { _id: 'prog_btech', name: 'Bachelor of Technology', code: 'BTECH', shortName: 'B.Tech' },
          branchId: { _id: 'branch_cse', name: 'Computer Science and Engineering', code: 'CSE', shortName: 'CSE' },
          academicYearId: { _id: 'ay_2026_2027', name: '2026-2027' },
          semesterId: { _id: 'sem_3', semesterNumber: 3 },
          subjectId: { _id: 'sub_cs301', subjectCode: 'CS301', subjectName: 'Data Structures and Algorithms', credits: 4, type: 'THEORY' },
          facultyId: { _id: 'fac_001', name: 'Dr. Ramesh Chandra Nayak', email: 'ramesh.nayak@kist.ac.in', facultyId: 'KIST-FAC-00001', department: 'Department of Computer Science & Engineering' },
          unitId: '1',
          visibility: 'PUBLISHED',
          status: 'ACTIVE',
          createdAt: new Date(Date.now() - 3600000 * 24 * 2).toISOString(),
          updatedAt: new Date().toISOString()
        },
        {
          _id: 'mat_002',
          materialId: 'KIST-MAT-00002',
          title: 'Data Structures Question Bank & University Exam Solutions',
          description: 'Previous 5 years solved university question papers for Semester 3 DSA.',
          materialType: 'QUESTION_BANK',
          fileName: 'DSA_QuestionBank_2024.pdf',
          fileUrl: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
          storageReference: 'kist_mat_sample_002.pdf',
          fileSize: 3100000,
          mimeType: 'application/pdf',
          programId: { _id: 'prog_btech', name: 'Bachelor of Technology', code: 'BTECH', shortName: 'B.Tech' },
          branchId: { _id: 'branch_cse', name: 'Computer Science and Engineering', code: 'CSE', shortName: 'CSE' },
          academicYearId: { _id: 'ay_2026_2027', name: '2026-2027' },
          semesterId: { _id: 'sem_3', semesterNumber: 3 },
          subjectId: { _id: 'sub_cs301', subjectCode: 'CS301', subjectName: 'Data Structures and Algorithms', credits: 4, type: 'THEORY' },
          facultyId: { _id: 'fac_001', name: 'Dr. Ramesh Chandra Nayak', email: 'ramesh.nayak@kist.ac.in', facultyId: 'KIST-FAC-00001', department: 'Department of Computer Science & Engineering' },
          unitId: 'All Units',
          visibility: 'PUBLISHED',
          status: 'ACTIVE',
          createdAt: new Date(Date.now() - 3600000 * 24).toISOString(),
          updatedAt: new Date().toISOString()
        },
        {
          _id: 'mat_003',
          materialId: 'KIST-MAT-00003',
          title: 'Unit 2: Java OOP Presentation Slides',
          description: 'Powerpoint presentation covering OOP inheritance, interfaces, and polymorphism.',
          materialType: 'PRESENTATION',
          fileName: 'CS302_Unit2_OOP_Slides.pptx',
          fileUrl: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
          storageReference: 'kist_mat_sample_003.pptx',
          fileSize: 1800000,
          mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          programId: { _id: 'prog_btech', name: 'Bachelor of Technology', code: 'BTECH', shortName: 'B.Tech' },
          branchId: { _id: 'branch_cse', name: 'Computer Science and Engineering', code: 'CSE', shortName: 'CSE' },
          academicYearId: { _id: 'ay_2026_2027', name: '2026-2027' },
          semesterId: { _id: 'sem_3', semesterNumber: 3 },
          subjectId: { _id: 'sub_cs302', subjectCode: 'CS302', subjectName: 'Object Oriented Programming with Java', credits: 3, type: 'THEORY' },
          facultyId: { _id: 'fac_001', name: 'Dr. Ramesh Chandra Nayak', email: 'ramesh.nayak@kist.ac.in', facultyId: 'KIST-FAC-00001', department: 'Department of Computer Science & Engineering' },
          unitId: '2',
          visibility: 'PUBLISHED',
          status: 'ACTIVE',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        },
        {
          _id: 'mat_004',
          materialId: 'KIST-MAT-00004',
          title: 'Java Exception Handling Draft Notes',
          description: 'Draft notes prepared for upcoming lecture.',
          materialType: 'NOTES',
          fileName: 'Exceptions_Draft.pdf',
          fileUrl: '',
          storageReference: 'kist_mat_sample_004.pdf',
          fileSize: 850000,
          mimeType: 'application/pdf',
          programId: { _id: 'prog_btech', name: 'Bachelor of Technology', code: 'BTECH', shortName: 'B.Tech' },
          branchId: { _id: 'branch_cse', name: 'Computer Science and Engineering', code: 'CSE', shortName: 'CSE' },
          academicYearId: { _id: 'ay_2026_2027', name: '2026-2027' },
          semesterId: { _id: 'sem_3', semesterNumber: 3 },
          subjectId: { _id: 'sub_cs302', subjectCode: 'CS302', subjectName: 'Object Oriented Programming with Java', credits: 3, type: 'THEORY' },
          facultyId: { _id: 'fac_001', name: 'Dr. Ramesh Chandra Nayak', email: 'ramesh.nayak@kist.ac.in', facultyId: 'KIST-FAC-00001', department: 'Department of Computer Science & Engineering' },
          unitId: '3',
          visibility: 'DRAFT',
          status: 'ACTIVE',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      ];
      try { localStorage.setItem('kist_study_materials_store', JSON.stringify(materials)); } catch (e) {}
    }

    const saveSyllabi = () => { try { localStorage.setItem('kist_syllabi_store', JSON.stringify(syllabi)); } catch (e) {} };
    const saveMaterials = () => { try { localStorage.setItem('kist_study_materials_store', JSON.stringify(materials)); } catch (e) {} };

    // --- 1. Syllabi Endpoints ---
    if (endpoint === '/api/syllabus' || endpoint.startsWith('/api/syllabus?') || endpoint.startsWith('/api/syllabi')) {
      if (method === 'GET') {
        return {
          success: true,
          count: syllabi.length,
          total: syllabi.length,
          syllabi: syllabi
        };
      }
      if (method === 'POST') {
        const newId = `KIST-SYL-${String(syllabi.length + 1).padStart(5, '0')}`;
        const created = {
          _id: `syl_${Date.now()}`,
          syllabusId: newId,
          ...payload,
          status: payload.status || 'ACTIVE',
          version: Number(payload.version) || 1,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        syllabi.unshift(created);
        saveSyllabi();
        return { success: true, message: `Syllabus ${newId} created successfully.`, syllabus: created };
      }
    }

    // Student & Faculty Syllabus
    if (endpoint === '/api/students/me/syllabus' || endpoint === '/api/syllabus/student/me' || endpoint === '/api/faculty/me/syllabus' || endpoint === '/api/syllabus/faculty/me') {
      const activeSyllabi = syllabi.filter(s => s.status === 'ACTIVE');
      return { success: true, count: activeSyllabi.length, syllabi: activeSyllabi };
    }

    // Single syllabus detail
    const sylMatch = endpoint.match(/^\/api\/syllabus\/([^\/?#]+)$/);
    if (sylMatch) {
      const id = sylMatch[1];
      const item = syllabi.find(s => s._id === id || s.syllabusId === id);
      if (!item) throw new Error('Syllabus not found');
      if (method === 'GET') return { success: true, syllabus: item, versions: [item] };
      if (method === 'PUT') {
        Object.assign(item, payload, { updatedAt: new Date().toISOString() });
        saveSyllabi();
        return { success: true, message: 'Syllabus updated successfully', syllabus: item };
      }
    }

    const sylStatusMatch = endpoint.match(/^\/api\/syllabus\/([^\/?#]+)\/status$/);
    if (sylStatusMatch && method === 'PATCH') {
      const id = sylStatusMatch[1];
      const item = syllabi.find(s => s._id === id || s.syllabusId === id);
      if (!item) throw new Error('Syllabus not found');
      item.status = payload.status || item.status;
      saveSyllabi();
      return { success: true, message: `Status updated to ${item.status}`, syllabus: item };
    }

    // --- 2. Study Materials Endpoints ---
    if (endpoint === '/api/study-materials' || endpoint.startsWith('/api/study-materials?')) {
      if (method === 'GET') {
        return {
          success: true,
          count: materials.length,
          total: materials.length,
          materials: materials
        };
      }
      if (method === 'POST') {
        const newId = `KIST-MAT-${String(materials.length + 1).padStart(5, '0')}`;
        const created = {
          _id: `mat_${Date.now()}`,
          materialId: newId,
          ...payload,
          fileName: payload.fileName || 'Material_File.pdf',
          fileUrl: payload.fileUrl || '/uploads/sample.pdf',
          storageReference: `kist_mat_${Date.now()}.pdf`,
          fileSize: payload.fileSize || 1024000,
          mimeType: payload.mimeType || 'application/pdf',
          visibility: payload.visibility || 'PUBLISHED',
          status: payload.status || 'ACTIVE',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        materials.unshift(created);
        saveMaterials();
        return { success: true, message: `Study material "${created.title}" uploaded successfully.`, material: created };
      }
    }

    // Faculty My Materials
    if (endpoint === '/api/study-materials/my' || endpoint === '/api/faculty/me/materials') {
      return { success: true, count: materials.length, materials };
    }

    // Student Me Materials (published only)
    if (endpoint === '/api/students/me/materials' || endpoint === '/api/study-materials/student/me') {
      const published = materials.filter(m => m.visibility === 'PUBLISHED' && m.status === 'ACTIVE');
      return { success: true, count: published.length, materials: published };
    }

    // Download/View
    const downloadMatch = endpoint.match(/^\/api\/study-materials\/(?:download\/)?([^\/?#]+)(?:\/download)?$/);
    if (downloadMatch && method === 'GET') {
      const id = downloadMatch[1];
      const item = materials.find(m => m._id === id || m.materialId === id || m.storageReference === id);
      if (item && item.fileUrl) {
        window.open(item.fileUrl, '_blank');
        return { success: true, message: 'Opening document...' };
      }
      return { success: true, message: 'Simulated file download for ' + (item ? item.fileName : id) };
    }

    // Single Material ID
    const matMatch = endpoint.match(/^\/api\/study-materials\/([^\/?#]+)$/);
    if (matMatch) {
      const id = matMatch[1];
      const item = materials.find(m => m._id === id || m.materialId === id);
      if (!item) throw new Error('Study material not found');
      if (method === 'GET') return { success: true, material: item };
      if (method === 'PUT') {
        Object.assign(item, payload, { updatedAt: new Date().toISOString() });
        saveMaterials();
        return { success: true, message: 'Material updated successfully', material: item };
      }
      if (method === 'DELETE') {
        item.status = 'INACTIVE';
        item.visibility = 'ARCHIVED';
        saveMaterials();
        return { success: true, message: 'Material deactivated successfully', material: item };
      }
    }

    const matStatusMatch = endpoint.match(/^\/api\/study-materials\/([^\/?#]+)\/status$/);
    if (matStatusMatch && method === 'PATCH') {
      const id = matStatusMatch[1];
      const item = materials.find(m => m._id === id || m.materialId === id);
      if (!item) throw new Error('Study material not found');
      if (payload.status) item.status = payload.status;
      if (payload.visibility) item.visibility = payload.visibility;
      saveMaterials();
      return { success: true, message: 'Status updated successfully', material: item };
    }

    return { success: true };
  },

  /**
   * Offline fallback handler for demonstration when Node backend is not actively running
   */
  mockLogin(payload) {
    const identifier = (payload.identifier || payload.email || payload.userId || '').toLowerCase().trim();
    const password = payload.password;
    const requestedRole = payload.role ? payload.role.toUpperCase() : null;

    if (!identifier || !password) {
      const err = new Error('Please provide identifier and password');
      err.status = 400;
      throw err;
    }

    const user = OFFLINE_SEED_USERS.find(
      (u) => u.email.toLowerCase() === identifier || u.userId.toLowerCase() === identifier
    );

    if (!user) {
      const err = new Error('Invalid credentials. User not found.');
      err.status = 401;
      throw err;
    }

    if (!password || password.length < 6) {
      const err = new Error('Invalid credentials. Password too short.');
      err.status = 401;
      throw err;
    }

    if (requestedRole && requestedRole !== user.role) {
      const err = new Error(`Account role mismatch. User is registered as ${user.role}, not ${requestedRole}.`);
      err.status = 403;
      throw err;
    }

    const safeUser = { ...user };
    delete safeUser.password;
    safeUser.lastLogin = new Date().toISOString();

    const mockToken = `kist_jwt_${btoa(JSON.stringify({ id: user.id, role: user.role, email: user.email }))}`;

    return {
      success: true,
      message: 'Login successful (Offline verification)',
      token: mockToken,
      user: safeUser,
    };
  },

  /**
   * Convenience HTTP methods
   */
  get(endpoint, headers = {}) {
    return this.request(endpoint, { method: 'GET', headers });
  },

  post(endpoint, body = {}, headers = {}) {
    const payload = typeof FormData !== 'undefined' && body instanceof FormData ? body : JSON.stringify(body);
    return this.request(endpoint, { method: 'POST', body: payload, headers });
  },

  put(endpoint, body = {}, headers = {}) {
    return this.request(endpoint, {
      method: 'PUT',
      body: JSON.stringify(body),
      headers,
    });
  },

  patch(endpoint, body = {}, headers = {}) {
    return this.request(endpoint, {
      method: 'PATCH',
      body: JSON.stringify(body),
      headers,
    });
  },

  async download(endpoint, fallbackFilename = 'download') {
    if (!API_CONFIG.baseUrl && !/^https?:\/\//i.test(endpoint)) throw new Error('KIST Worker API URL is not configured.');
    const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    const url = /^https?:\/\//i.test(endpoint) ? endpoint : new URL(cleanEndpoint, `${API_CONFIG.baseUrl}/`).toString();
    const token = this.getToken();
    if (!token) { const error = new Error('Your session has expired. Please sign in again.'); error.status = 401; throw error; }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 120000) : null;
    let response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: '*/*' },
        credentials: 'omit',
        ...(controller ? { signal: controller.signal } : {}),
      });
    } catch (downloadError) {
      if (downloadError && downloadError.name === 'AbortError') {
        const timeoutError = new Error('The download timed out. Please retry.');
        timeoutError.status = 504;
        throw timeoutError;
      }
      throw downloadError;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
    if (!response.ok) {
      const raw = await response.text().catch(() => ''); let message = `Download failed with status ${response.status}`;
      try { const payload = JSON.parse(raw); if (payload.message) message = payload.message; } catch (_) { if (raw) message = raw.slice(0, 300); }
      const error = new Error(message); error.status = response.status; throw error;
    }
    const blob = await response.blob(); if (!blob.size) throw new Error('The server returned an empty file.');
    let filename = fallbackFilename || 'download'; const disposition = response.headers.get('Content-Disposition') || '';
    const utf8Name = disposition.match(/filename\*=UTF-8''([^;]+)/i); const plainName = disposition.match(/filename="?([^";]+)"?/i);
    try { if (utf8Name) filename = decodeURIComponent(utf8Name[1]); else if (plainName) filename = plainName[1]; } catch (_) {}
    const objectUrl = URL.createObjectURL(blob); const link = document.createElement('a');
    link.href = objectUrl; link.download = filename; link.style.display = 'none'; document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    return { success: true, filename };
  },

  delete(endpoint, headers = {}) {
    return this.request(endpoint, { method: 'DELETE', headers });
  },
};

window.api = api;
