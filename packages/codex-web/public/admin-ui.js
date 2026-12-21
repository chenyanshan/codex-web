(function installCodexWebAdminUi(globalObject) {
  globalObject.CodexWebAdminCopy = { 'zh-CN': Object.freeze({
    "Email": "邮箱",
    'Loading...': '加载中…',
    'Roles': '角色',
    Members: '普通成员',
    CWD: 'CWD',
    Writer: '写作者',
    'User ID': '用户 ID',
    Role: '角色',
    Status: '状态',
    Disabled: '已停用',
    'Add Project': '添加项目',
    'Edit Project': '编辑项目',
    'Add Role': '添加角色',
    'Edit Role': '编辑角色',
    'Edit User': '编辑用户',
    'Add User': '添加用户',
    '{count} projects': '{count} 个项目',
    '{count} roles': '{count} 个角色',
    '{count} users': '{count} 个用户',
    '{count} sessions': '{count} 个会话',
    'Uptime (seconds)': '运行时长（秒）',
    'Build': '构建版本',
    'Requests': '请求数',
    'Authentication': '身份验证',
    'Filters': '筛选',
    'Not archived': '未归档',
    'Session filters': '会话筛选',
    'Filtered sessions': '已筛选会话',
    'Unsaved changes': '尚未保存',
    'Load the required list to edit these settings.': '请先加载所需列表，再编辑这些设置。',
    'Leave blank to use the folder name.': '留空则使用文件夹名称。',
    "No signed-in devices.": "暂无已登录设备。",
    "Account details": "账户详情",
    "Administrative access": "管理员权限",
    "Project access": "项目访问权限",
    "No projects assigned": "未分配项目",
    "Choose a session to review": "选择要查看的会话",
    "View recorded messages and work details in read-only mode.": "以只读方式查看会话记录与工作详情。",
    "Service overview": "服务概况",
    "Managed storage": "受管理存储",
    "Uptime": "运行时间",
    "This user will lose access. This action cannot be undone.": "此用户将无法再访问。此操作无法撤销。",
    "Team accounts and public shares will lose access. You may need to sign in again with the single-user password.": "团队账户和公开分享将无法再访问。你可能需要使用单用户密码重新登录。",
    "Create sessions": "创建会话",
    'Could not load {resource}.': '{resource}加载失败。',
    'Session pages': '会话分页',
    'Previous page': '上一页',
    'Next page': '下一页',
    'Members can view work details': '普通成员可查看工作详情',
    'Admin only': '仅管理员',
    'Project Management': '项目管理',
    'Role Management': '角色管理',
    'User Management': '用户管理',
    'Session Audit': '会话审计',
    'Admin sections': '管理分区',
    'All users': '所有用户',
    'All projects': '所有项目',
    'Display Name': '显示名称',
    'auto from CWD': '从 CWD 自动生成',
    'Save Project': '保存项目',
    'Role ID': '角色 ID',
    'Save Role': '保存角色',
    'At least 8 chars': '至少 8 个字符',
    'Save User': '保存用户',
    'No roles available': '暂无可用角色',
    'No role': '无角色',
    'No projects available.': '暂无可用项目。',
    'No projects configured.': '尚未配置项目。',
    'No users configured.': '尚未配置用户。',
    'No roles configured.': '尚未配置角色。',
    'No sessions found.': '未找到会话。',
    'Configured Projects': '已配置项目',
    'Configured Roles': '已配置角色',
    'Team Members': '团队成员',
    'Active session limit': '活动会话上限',
    'Session detail': '会话详情',
    'Clear filters': '清除筛选',
    'Delete user {name}?': '删除用户 {name}？',
    'Disable multi-user mode?': '关闭多用户模式？',
    'Current account': '当前账号',
    'Active sessions': '活动会话',
    'Service metrics': '服务指标',
    'API P95 (ms)': 'API P95（毫秒）',
    'Active event connections': '当前事件连接',
    'Stream recoveries / resets': '事件重放 / 重置',
    'Managed storage limit': '托管存储上限',
    'Project upload limit': '项目上传上限',
    'Storage cleanup failures': '存储清理失败次数',
    'P95 uses recent completed requests; event connections measure the handshake.': 'P95 统计最近完成的请求；事件连接统计握手耗时。',
    'Request type': '请求类型',
    'Errors (5xx)': '服务错误（5xx）',
    'Client errors (4xx)': '请求错误（4xx）',
    'P95 (ms)': 'P95（毫秒）',
    'Uploads': '上传',
    'Event connection': '事件连接',
    'Other API': '其他 API',
    'Static files': '静态资源',
    'Health checks': '健康检查',
    'File transfers': '文件传输',
  }) };

  function createRenderer(context) {
    const {
      state, document, t, escapeHtml: h, escapeAttribute: a, projectVisibleName,
      apiFetch, isAdminPrincipal, getGeneration, isAuthRequestCurrent, handleApiError,
      render, listenRendered, cancelSessionOpen, openAdminObservedSession,
    } = context;
    const { createStore, createFacade, adminSessionsPath, normalizeAdminSessionState, projectGrantsFromProjectIds } = globalObject.CodexWebAdminData;
    const editors = globalObject.CodexWebAdminEditor.createStore();
    const sidebarSelections = new WeakMap();
    const resources = createStore({
      request: apiFetch,
      onError: error => { if ([401, 403].includes(error?.status)) handleApiError(error); },
    });
    const { load: loadAdminResource, refresh: refreshAdminConsole } = createFacade({
      state, store: resources, currentPage: currentAdminPage, isAdmin: isAdminPrincipal,
      generation: getGeneration, isCurrent: isAuthRequestCurrent,
      sessionsPath: adminSessionsPath, normalizeItems: normalizeAdminItems, render,
    });
    const { saveAdminRecord, updateAdminSettings } = globalObject.CodexWebAdminEditor.createWriter({
      state, ADMIN_EDITORS: editors, isAdminPrincipal, getGeneration, isAuthRequestCurrent,
      apiFetch, loadAdminResource, handleApiError, render, t,
    });

    function pageItemCount(page) {
      const admin = state.admin;
      if (page === 'projects') return admin.projects.length;
      if (page === 'roles') return admin.roles.length;
      if (page === 'users') return admin.users.length;
      return admin.sessions.length;
    }

    function renderNavIcon(page) {
      const paths = {
        system: '<path d="M5 5h14v10H5zM8 20h8M12 15v5"/>',
        sessions: '<path d="M4 5h16v14H4zM8 9h8M8 13h5"/>',
        projects: '<path d="M3 6h7l2 2h9v11H3z"/>',
        roles: '<path d="M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm-7 16c.7-4 3-6 7-6s6.3 2 7 6"/>',
        users: '<path d="M9 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm7 2a2.5 2.5 0 1 1 0 5M3 20c.5-4 2.5-6 6-6s5.5 2 6 6m1-5c3 0 4.5 1.7 5 5"/>',
      };
      return `<svg class="admin-nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths[page] || paths.sessions}</svg>`;
    }

    function renderSidebar() {
      const currentPage = currentAdminPage();
      const pages = [['sessions', 'Sessions'], ['projects', 'Projects'], ['roles', 'Roles'], ['users', 'Users'], ['system', 'System']];
      return `<nav class="admin-sidebar" aria-label="${a(t('Admin sections'))}">${pages.map(([id, label]) => `
        <button class="admin-sidebar-button" type="button" data-admin-page="${a(id)}" aria-pressed="${String(currentPage === id)}"${currentPage === id ? ' aria-current="page"' : ''}>
          ${renderNavIcon(id)}<span>${h(t(label))}</span>${id === 'system' ? '' : `<span class="admin-nav-count" data-i18n-skip>${h(resources.get(id).loaded ? String(pageItemCount(id)) : '—')}</span>`}
        </button>`).join('')}</nav>`;
    }

    function renderPageHeading(title, count, countName) {
      return `<header class="admin-page-heading"><h2>${h(t(title))}</h2><span class="admin-page-count" data-i18n-skip>${h(t(`{count} ${countName}`, { count }))}</span></header>`;
    }

    function editorForm(kind, entity, draft, fields, label) {
      const id = entity?.id || '';
      const dependencyName = kind === 'user' ? 'roles' : kind === 'role' ? 'projects' : '';
      const dependency = dependencyName ? resources.get(dependencyName) : null;
      const unavailable = dependency?.key && !dependency.loaded;
      return `<form class="admin-form" id="admin-${kind}-form" data-admin-editor="${kind}" data-entity-id="${a(id)}" data-reconcile-key="${a(`${kind}:${id || 'new'}`)}" data-dirty="${String(draft.dirty)}" aria-busy="${String(draft.saving)}"${draft.error ? ` aria-describedby="admin-${kind}-error"` : ''}>
        <p class="admin-edit-status" role="status">${draft.dirty ? h(t('Unsaved changes')) : ''}</p>
        ${unavailable ? `<div class="admin-editor-dependency"><p class="meta">${h(t('Load the required list to edit these settings.'))}</p>${resourceFeedback(dependencyName)}</div>` : ''}
        ${draft.error ? `<div class="admin-editor-error" id="admin-${kind}-error" role="alert" tabindex="-1" data-i18n-skip>${h(draft.error)}</div>` : ''}
        <fieldset class="admin-editor-fields"${draft.saving || unavailable ? ' disabled' : ''}>${fields}</fieldset>
        <div class="admin-form-actions"><button class="primary compact-button" type="submit"${draft.saving || unavailable ? ' disabled' : ''}>${h(t(draft.saving ? 'Saving...' : label))}</button><button class="ghost compact-button" type="button" id="admin-${kind}-edit-cancel"${draft.saving ? ' disabled' : ''}>${h(t('Cancel'))}</button></div>
      </form>`;
    }

    function renderProjectForm() {
      const entity = adminEditingProject();
      const draft = editors.get('project', entity?.id || '', {
        displayName: entity?.displayName || '', cwd: entity?.cwd || '', activeSessionLimit: entity?.activeSessionLimit ?? '',
        enabled: entity?.enabled !== false, showWorkDetailsToMembers: entity?.showWorkDetailsToMembers !== false,
      });
      const project = draft.values;
      return editorForm('project', entity, draft, `
          <div class="admin-form-grid">
            <label class="field"><span>Display Name</span><input name="displayName" autocomplete="off" placeholder="auto from CWD" value="${a(project.displayName)}" aria-describedby="admin-project-name-help"><small class="meta" id="admin-project-name-help">${h(t('Leave blank to use the folder name.'))}</small></label>
            <label class="field"><span>${h(t('Working directory'))}</span><input name="cwd" autocomplete="off" placeholder="/Users/name/repo" value="${a(project.cwd)}" required></label>
            <label class="field"><span>${h(t('Active session limit'))}</span><input name="activeSessionLimit" type="number" min="1" step="1" inputmode="numeric" placeholder="30" value="${a(String(project.activeSessionLimit))}"></label>
          </div>
          <label class="admin-check-row"><input name="enabled" type="checkbox"${project.enabled ? ' checked' : ''}><span>Enabled</span></label>
          <label class="admin-check-row"><input name="showWorkDetailsToMembers" type="checkbox"${project.showWorkDetailsToMembers ? ' checked' : ''}><span>Members can view work details</span></label>`, 'Save Project');
    }

    function renderProjectCheckboxes(selectedProjectIds = [], { name = 'projectIds', legend = 'Projects' } = {}) {
      const projects = state.admin.projects;
      if (!projects.length) return `<div class="meta">${h(t('No projects available.'))}</div>`;
      const selected = new Set(selectedProjectIds);
      return `<fieldset class="admin-fieldset"><legend>${h(t(legend))}</legend>${projects.map((project) => `
        <label class="admin-check-row"><input name="${a(name)}" type="checkbox" value="${a(project.id)}"${selected.has(project.id) ? ' checked' : ''}><span data-i18n-skip>${h(adminProjectVisibleName(project))}</span></label>`).join('')}</fieldset>`;
    }

    function renderRoleForm() {
      const entity = adminEditingRole();
      const draft = editors.get('role', entity?.id || '', { id: entity?.id || '', name: entity?.name || '', projectIds: adminRoleProjectIds(entity) });
      const role = draft.values;
      return editorForm('role', entity, draft, `
          <div class="admin-form-grid">
            <label class="field"><span>Role ID</span><input name="id" autocomplete="off" placeholder="role_writer" value="${a(role.id)}" required${entity ? ' readonly' : ''}></label>
            <label class="field"><span>Name</span><input name="name" autocomplete="off" placeholder="Writer" value="${a(role.name)}" required></label>
          </div>
          ${renderProjectCheckboxes(role.projectIds)}`, 'Save Role');
    }

    function renderRoleSelect({ id = 'admin-user-role-select', name = 'roleId', value = '' } = {}) {
      const roles = state.admin.roles;
      if (!roles.length) return `<select id="${a(id)}" name="${a(name)}" data-i18n-skip><option value="">${h(t('No roles available'))}</option></select>`;
      const selectedValue = String(value || '');
      return `<select id="${a(id)}" name="${a(name)}" data-i18n-skip><option value=""${selectedValue ? '' : ' selected'}>${h(t('No role'))}</option>${roles.map((role) => `<option value="${a(role.id)}"${role.id === selectedValue ? ' selected' : ''} data-i18n-skip>${h(role.name || role.id)}</option>`).join('')}</select>`;
    }

    function renderUserForm() {
      const entity = adminEditingUser();
      const draft = editors.get('user', entity?.id || '', { username: entity?.username || '', email: entity?.email || '', password: '', enabled: entity?.enabled !== false, roleId: adminUserRoleId(entity) });
      const user = draft.values;
      return editorForm('user', entity, draft, `
          <div class="admin-form-grid">
            <label class="field"><span>Username</span><input name="username" autocomplete="username" placeholder="writer" value="${a(user.username)}" required${entity ? ' readonly' : ''}></label>
            <label class="field"><span>${h(t('Email'))}</span><input name="email" type="email" autocomplete="email" placeholder="writer@example.com" value="${a(user.email)}"></label>
            ${entity ? '' : `<label class="field"><span>Password</span><input name="password" type="password" autocomplete="new-password" placeholder="At least 8 chars" minlength="8" value="${a(user.password)}" required></label>`}
          </div>
          <label class="admin-check-row"><input name="enabled" type="checkbox"${user.enabled ? ' checked' : ''}><span>Enabled</span></label>
          <label class="field"><span>Role</span>${renderRoleSelect({ value: user.roleId })}</label>`, entity ? 'Save' : 'Save User');
    }

    function renderProjects() {
      const projects = state.admin.projects;
      if (!projects.length) return `<div class="meta admin-empty-list">${h(t('No projects configured.'))}</div>`;
      return `<div class="admin-record-header admin-project-header" aria-hidden="true"><span>${h(t('Project'))}</span><span>${h(t('Status'))}</span><span>${h(t('Active session limit'))}</span><span>${h(t('Work details'))}</span><span>${h(t('Actions'))}</span></div>` + projects.map(project => `<article class="admin-row admin-project-row" data-selected="${String(state.admin.editingProjectId === project.id)}"><div class="admin-record-content">
        <span class="admin-row-main" data-i18n-skip>${h(adminProjectVisibleName(project))}</span>
        <span class="admin-record-path" data-i18n-skip>${h(project.cwd || project.id || '')}</span>
        </div><div class="admin-record-cell"><span class="admin-field-label">${h(t('Status'))}</span><span class="admin-status-badge" data-tone="${project.enabled === false ? 'muted' : 'success'}">${h(t(project.enabled === false ? 'Disabled' : 'Active'))}</span></div>
        <div class="admin-record-cell admin-number"><span class="admin-field-label">${h(t('Active session limit'))}</span><span data-i18n-skip>${h(String(project.activeSessionLimit ?? 30))}</span></div>
        <div class="admin-record-cell"><span class="admin-field-label">${h(t('Work details'))}</span><span>${h(t(project.showWorkDetailsToMembers === false ? 'Admin only' : 'Members'))}</span></div>
        <div class="admin-record-actions"><button class="ghost compact-button" type="button" data-admin-edit-project="${a(project.id || '')}">${h(t('Edit'))}</button></div></article>`).join('');
    }

    function renderUsers() {
      const users = state.admin.users;
      if (!users.length) return `<div class="meta admin-empty-list">${h(t('No users configured.'))}</div>`;
      return `<div class="admin-record-header admin-user-header" aria-hidden="true"><span>${h(t('Account'))}</span><span>${h(t('Status'))}</span><span>${h(t('Role'))}</span><span>${h(t('Actions'))}</span></div>` + users.map((user) => {
        const role = state.admin.roles.find(item => item.id === adminUserRoleId(user));
        const currentAccount = String(state.authSession?.principal?.userId || '') === String(user?.id || '');
        const draft = editors.peek('user', user.id) || {};
        return `<article class="admin-row admin-user-row" data-selected="${String(state.admin.editingUserId === user.id)}"><div class="admin-user-identity">
          <div class="admin-row-title-line"><span class="admin-row-main" data-i18n-skip>${h(user.username || user.id)}</span>${currentAccount ? `<span class="admin-status-badge">${h(t('Current account'))}</span>` : ''}</div>
          <span class="admin-row-meta" data-i18n-skip>${h(user.email || '')}</span><details class="admin-record-identifiers"><summary>${h(t('Account details'))}</summary><span data-i18n-skip>${h(user.id || '')}<br>${h(adminUserRoleId(user) || '')}</span></details></div>
          <div class="admin-record-cell"><span class="admin-field-label">${h(t('Status'))}</span><span class="admin-status-badge" data-tone="${user.enabled === false ? 'muted' : 'success'}">${h(t(user.enabled === false ? 'Disabled' : 'Active'))}</span></div>
          <div class="admin-record-cell admin-role-projects"><span class="admin-field-label">${h(t('Role'))}: </span><span data-i18n-skip>${h(role?.name || role?.id || adminUserRoleId(user) || t('No role'))}</span></div>
          <div class="admin-record-actions admin-user-action-row"><button class="ghost compact-button" type="button" data-admin-edit-user="${a(user.id || '')}">${h(t('Edit'))}</button><details class="admin-row-more"><summary>${h(t('More'))}</summary><div class="admin-row-secondary"><button class="ghost compact-button" type="button" data-admin-toggle-user-id="${a(user.id || '')}" data-admin-toggle-user-enabled="${user.enabled === false ? 'true' : 'false'}"${currentAccount || draft.saving ? ' disabled' : ''}>${h(t(draft.saving ? 'Saving...' : user.enabled === false ? 'Enable' : 'Disable'))}</button><button class="danger compact-button" type="button" data-admin-delete-user-id="${a(user.id || '')}"${currentAccount || draft.saving ? ' disabled' : ''}>${h(t('Delete'))}</button></div></details></div>
          ${draft.error ? `<div class="admin-editor-error" role="alert" data-i18n-skip>${h(draft.error)}</div>` : ''}
        </article>`;
      }).join('');
    }

    function renderRoles() {
      const roles = state.admin.roles;
      if (!roles.length) return `<div class="meta admin-empty-list">${h(t('No roles configured.'))}</div>`;
      return `<div class="admin-record-header admin-role-header" aria-hidden="true"><span>${h(t('Role'))}</span><span>${h(t('Project access'))}</span><span>${h(t('Actions'))}</span></div>` + roles.map((role) => {
        const projectNames = adminRoleProjectIds(role).map((projectId) => {
          const grant = role.projectGrants?.find(item => item.projectId === projectId);
          const permissions = [[grant?.canRead, 'Read'], [grant?.canCreate, 'Create sessions'], [grant?.canWrite, 'Write']].filter(([enabled]) => enabled).map(([, label]) => t(label));
          return { name: adminProjectNameById(projectId, projectId), permissions };
        });
        return `<article class="admin-row admin-role-row" data-selected="${String(state.admin.editingRoleId === role.id)}"><div class="admin-record-content"><div class="admin-row-title-line"><span class="admin-row-main" data-i18n-skip>${h(role.name || role.id)}</span>${role.isAdmin ? `<span class="admin-status-badge">${h(t('admin'))}</span>` : ''}</div><span class="admin-row-meta" data-i18n-skip>${h(role.id || '')}</span></div><div class="admin-role-access"><span class="admin-role-projects">${h(t(role.isAdmin ? 'Administrative access' : 'Project access'))}</span>${projectNames.length ? `<ul class="admin-project-access">${projectNames.map(name => `<li data-i18n-skip>${h(name.name)}${name.permissions.length ? ` <span class="admin-row-meta">(${h(name.permissions.join(', '))})</span>` : ''}</li>`).join('')}</ul>` : role.isAdmin ? '' : `<span class="admin-row-meta">${h(t('No projects assigned'))}</span>`}</div><div class="admin-record-actions"><button class="ghost compact-button" type="button" data-admin-edit-role="${a(role.id || '')}">${h(t('Edit'))}</button></div></article>`;
      }).join('');
    }

    function renderSessions() {
      if (!state.admin.sessions.length) return `<div class="meta">${h(t('No sessions found.'))}</div>`;
      const users = new Map(state.admin.users.map(user => [String(user.id), user]));
      const projects = new Map(state.admin.projects.map(project => [String(project.id).trim(), project]));
      return sortedAdminSessions().slice((state.admin.sessionsPage || 0) * 30, ((state.admin.sessionsPage || 0) + 1) * 30).map((session) => {
        const userId = String(session.ownerUserId || session.userId || '');
        const owner = users.get(userId)?.username || userId || 'unknown';
        const project = projects.get(String(session.projectId || '').trim());
        const projectName = project ? adminProjectVisibleName(project) : String(session.projectDisplayName || '').trim() || 'Unknown project';
        const modeLabel = session.archived === true ? t('Archived') : t('Not archived');
        const summary = String(session.summary || '').trim();
        const selected = String(state.admin.observedSession?.id || '') === String(session.id || '');
        const updatedAt = String(session.updatedAt || session.createdAt || '');
        const timestamp = context.formatShortDateTime(updatedAt);
        return `<article class="admin-row admin-session-row" data-selected="${String(selected)}"><button class="admin-session-open" type="button" data-admin-session-id="${a(session.id)}" aria-pressed="${String(selected)}"><span class="admin-row-title-line"><span class="admin-row-main" data-i18n-skip>${h(context.sessionDisplayTitle({ ...session, firstUserInput: session.summary }))}</span><span class="admin-status-badge" data-tone="${session.archived === true ? 'muted' : 'success'}">${h(modeLabel)}</span></span><span class="admin-session-summary${summary ? '' : ' is-empty'}"${summary ? ' data-i18n-skip' : ''}>${h(summary || t('No prompt preview'))}</span><span class="admin-session-footer"><span class="admin-row-meta" data-i18n-skip title="${a(session.id)}">${h(`${owner} · ${projectName}`)}</span>${timestamp ? `<time class="admin-row-meta" datetime="${a(updatedAt)}" data-i18n-skip>${h(timestamp)}</time>` : ''}</span></button></article>`;
      }).join('');
    }

    function resourceFeedback(name) {
      const info = resources.get(name);
      if (info.error) return `<div class="admin-resource-error" role="alert"><span>${h(t('Could not load {resource}.', { resource: t({ projects: 'Projects', roles: 'Roles', users: 'Users', settings: 'System', sessions: 'Sessions', metrics: 'Service metrics', version: 'Build', devices: 'Signed-in devices' }[name]) }))} <span data-i18n-skip>${h(info.error)}</span></span><button class="ghost compact-button" type="button" data-admin-retry="${name}">${h(t('Retry'))}</button></div>`;
      return info.loading ? `<div class="admin-inline-status" role="status">${h(t(info.loaded ? 'Refreshing' : 'Loading...'))}</div>` : '';
    }

    function renderManagementPage(kind, title, collection, entity, form, records) {
      const admin = state.admin, name = `${kind}s`, info = resources.get(name);
      const isOpen = admin.editorKind === kind || Boolean(entity);
      return `<section class="admin-management-page"><div class="admin-audit-heading">${renderPageHeading(title, info.key && !info.loaded ? '—' : admin[name].length, name)}${isOpen ? '' : `<button class="primary compact-button" type="button" data-admin-add="${kind}">${h(t(`Add ${kind[0].toUpperCase()}${kind.slice(1)}`))}</button>`}</div>
        ${resourceFeedback(name)}<div class="admin-management-grid${isOpen ? ' has-editor' : ''}">
          <section class="admin-collection-panel"><div class="admin-section-heading visually-hidden"><h3>${h(t(collection))}</h3></div><div class="admin-list" data-i18n-skip>${info.key && !info.loaded ? '' : records()}</div></section>
          ${isOpen ? `<section class="admin-editor-panel"><h3>${h(t(`${entity ? 'Edit' : 'Add'} ${kind[0].toUpperCase()}${kind.slice(1)}`))}</h3>${form()}</section>` : ''}
        </div></section>`;
    }

    function renderProjectPage() { return renderManagementPage('project', 'Project Management', 'Configured Projects', adminEditingProject(), renderProjectForm, renderProjects); }
    function renderRolePage() { return `${state.admin.editorKind === 'role' || adminEditingRole() ? '' : resourceFeedback('projects')}${renderManagementPage('role', 'Role Management', 'Configured Roles', adminEditingRole(), renderRoleForm, renderRoles)}`; }
    function renderUserPage() { return `${state.admin.editorKind === 'user' || adminEditingUser() ? '' : resourceFeedback('roles')}${renderManagementPage('user', 'User Management', 'Team Members', adminEditingUser(), renderUserForm, renderUsers)}`; }

    function renderAuditPage() {
      const admin = state.admin;
      const filterCount = Number(Boolean(admin.filterUserId)) + Number(Boolean(admin.filterProjectId));
      const hasFilters = Boolean(filterCount || admin.filterState !== 'all');
      return `<section class="admin-audit-page"><div class="admin-audit-heading">${renderPageHeading('Session Audit', `${admin.sessions.length}${admin.sessionsHasMore ? '+' : ''}`, 'sessions')}<div class="admin-heading-actions"><button class="ghost compact-button" type="button" id="admin-session-refresh"${admin.loading ? ' disabled' : ''}>${h(t(admin.loading ? 'Refreshing' : 'Refresh'))}</button></div></div>
        <div class="admin-audit-controls">
          <label class="field" for="admin-session-state-filter"><span>${h(t('Session'))}</span><select id="admin-session-state-filter" name="adminSessionStateFilter" data-i18n-skip${admin.loading ? ' disabled' : ''}><option value="all"${admin.filterState === 'all' ? ' selected' : ''}>${h(t('All Sessions'))}</option><option value="active"${admin.filterState === 'active' ? ' selected' : ''}>${h(t('Active sessions'))}</option><option value="archived"${admin.filterState === 'archived' ? ' selected' : ''}>${h(t('Archived sessions'))}</option></select></label>
          <details class="admin-filter-disclosure"${admin.filtersExpanded ?? filterCount > 0 ? ' open' : ''}><summary>${h(t('Filters'))}${filterCount ? ` <span class="admin-filter-count" data-i18n-skip>${filterCount}</span>` : ''}</summary>
            <div class="admin-filter-row" aria-label="${a(t('Session filters'))}">
          <label class="field" for="admin-session-user-filter"><span>${h(t('User'))}</span><select id="admin-session-user-filter" name="adminUserFilter" data-i18n-skip${admin.loading ? ' disabled' : ''}><option value="">${h(t('All users'))}</option>${admin.users.map((user) => `<option value="${a(user.id)}"${admin.filterUserId === user.id ? ' selected' : ''} data-i18n-skip>${h(user.username || user.id)}</option>`).join('')}</select></label>
          <label class="field" for="admin-session-project-filter"><span>${h(t('Project'))}</span><select id="admin-session-project-filter" name="adminProjectFilter" data-i18n-skip${admin.loading ? ' disabled' : ''}><option value="">${h(t('All projects'))}</option>${adminAuditProjects().map((project) => `<option value="${a(project.id)}"${admin.filterProjectId === project.id ? ' selected' : ''} data-i18n-skip>${h(projectVisibleName(project, project.id))}</option>`).join('')}</select></label>

            </div>
          </details>
        </div>${hasFilters ? `<div class="admin-applied-filters"><span class="meta">${h(t('Filtered sessions'))}</span><button class="ghost compact-button" type="button" id="admin-session-clear-filters">${h(t('Clear filters'))}</button></div>` : ''}
        ${['sessions', 'users', 'projects'].map(resourceFeedback).join('')}${admin.observedSessionError ? `<div class="admin-resource-error" role="alert">${h(admin.observedSessionError)}</div>` : ''}<div class="admin-list admin-session-list" data-i18n-skip>${resources.get('sessions').key && !resources.get('sessions').loaded ? '' : renderSessions()}</div>${renderSessionPagination()}</section>`;
    }

    function renderSessionPagination() {
      const admin = state.admin, page = admin.sessionsPage || 0;
      const newer = (page + 1) * 30 < admin.sessions.length || admin.sessionsHasMore;
      if (!page && !newer) return '';
      return `<nav class="admin-pagination" aria-label="${a(t('Session pages'))}"><button class="ghost compact-button" type="button" data-admin-session-page="${page - 1}"${page === 0 || admin.loading ? ' disabled' : ''}>${h(t('Previous page'))}</button><span class="meta">${page + 1}</span><button class="ghost compact-button" type="button" data-admin-session-page="${page + 1}"${!newer || admin.loading ? ' disabled' : ''}>${h(t('Next page'))}</button></nav>`;
    }

    function renderContent() {
      const page = currentAdminPage();
      if (page === 'roles') return renderRolePage();
      if (page === 'users') return renderUserPage();
      if (page === 'sessions') return renderAuditPage();
      if (page === 'system') return renderSystemPage();
      return renderProjectPage();
    }

    function renderSystemPage() {
      const admin = state.admin, metrics = admin.metrics, http = metrics?.http, storage = metrics?.storage;
      const number = value => Number.isFinite(value) ? String(Math.round(value * 10) / 10) : '—';
      const bytes = value => Number.isFinite(value) ? `${number(value / 1048576)} MiB` : '—';
      const row = (label, value, warning = false) => `<div${warning ? ' class="admin-metric-warning"' : ''}><dt>${h(t(label))}</dt><dd data-i18n-skip>${h(value)}</dd></div>`;
      const labels = { sessions: 'Sessions', status: 'Execution status', history: 'History', admin: 'Administration', upload: 'Uploads', report: 'Reports', files: 'File transfers', events: 'Event connection', auth: 'Authentication', api: 'Other API', static: 'Static files', health: 'Health checks', other: 'Other' };
      return `<section class="admin-system-page"><div class="admin-audit-heading"><h2>${h(t('System'))}</h2><button class="ghost compact-button" type="button" id="admin-system-refresh"${admin.loading ? ' disabled' : ''}>${h(t('Refresh'))}</button></div>
        ${['version', 'metrics', 'devices', 'settings'].map(resourceFeedback).join('')}
        <section class="admin-system-section"><h3>${h(t('Service overview'))}</h3><dl class="admin-system-facts">${row('Build', admin.version?.buildId || '—')}${row('Uptime', Number.isFinite(http?.uptimeSeconds) ? `${Math.floor(http.uptimeSeconds / 86400)}d ${Math.floor(http.uptimeSeconds % 86400 / 3600)}h ${Math.floor(http.uptimeSeconds % 3600 / 60)}m` : '—')}${row('API P95 (ms)', http?.samples ? number(http.requestP95Ms) : '—')}${row('Active event connections', number(http?.activeStreams))}${row('Stream recoveries / resets', http ? `${number(http.sseReplays)} / ${number(http.sseResets)}` : '—')}</dl></section><section class="admin-system-section"><h3>${h(t('Managed storage'))}</h3><dl class="admin-system-facts">${row('Managed storage limit', bytes(storage?.managedStorageMaxBytes))}${row('Project upload limit', bytes(storage?.projectUploadMaxBytes))}${row('Storage cleanup failures', number(storage?.backgroundFailures), storage?.backgroundFailures > 0)}</dl></section>
        ${http?.routes ? `<section class="admin-system-section"><h3>${h(t('Service metrics'))}</h3><p class="meta">${h(t('P95 uses recent completed requests; event connections measure the handshake.'))}</p><div class="admin-metrics-scroll" role="region" aria-label="${h(t('Service metrics'))}" tabindex="0"><table class="admin-table"><thead><tr>${['Request type', 'Requests', 'Errors (5xx)', 'Client errors (4xx)', 'P95 (ms)'].map(label => `<th>${h(t(label))}</th>`).join('')}</tr></thead><tbody>${Object.entries(http.routes).map(([name, value]) => `<tr><td>${h(t(labels[name] || name))}</td><td>${number(value.requests)}</td><td${value.errors > 0 ? ' class="admin-metric-warning"' : ''}>${number(value.errors)}</td><td>${number(value.clientErrors)}</td><td>${value.samples ? number(value.requestP95Ms) : '—'}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
        <section class="admin-system-section"><h3>${h(t('Signed-in devices'))}</h3>${!admin.devices?.length && resources.get('devices').loaded ? `<p class="meta">${h(t('No signed-in devices.'))}</p>` : ''}<ul class="auth-devices">${(admin.devices || []).map(device => `<li><span data-i18n-skip>${h(device.deviceName || t('Device'))}${device.current ? ` · ${h(t('This device'))}` : ''}<small>${h(context.formatShortDateTime(device.lastSeenAt))}</small></span></li>`).join('')}</ul></section>
        ${context.renderAdminSettingsSection({ showLoadingNote: true })}
      </section>`;
    }

    function renderObservedPanel() {
      const admin = state.admin;
      if (currentAdminPage() !== 'sessions' || !context.isDesktopLayout()) return '';
      if (admin.observedSessionLoading) return `<section class="admin-observed-panel" aria-label="${a(t('Session detail'))}" aria-busy="true"><div class="empty-state">${h(t('Loading session'))}</div></section>`;
      if (!admin.observedSession) return `<section class="admin-observed-panel is-empty" aria-label="${a(t('Session detail'))}"><header class="admin-observed-placeholder-header"><strong>${h(t('Session detail'))}</strong><span class="admin-status-badge">${h(t('Read only'))}</span></header><div class="empty-state"><div><h3>${h(t('Choose a session to review'))}</h3><p>${h(t('View recorded messages and work details in read-only mode.'))}</p></div></div></section>`;
      return `<section class="admin-observed-panel" aria-label="${a(t('Session detail'))}" data-i18n-skip>${context.renderChatContent({ desktop: true })}</section>`;
    }

    function renderSections() {
      const page = currentAdminPage();
      return `<div class="admin-layout" data-admin-current-page="${a(page)}" aria-busy="${String(state.admin.loading)}"><aside class="admin-navigation">${renderSidebar()}</aside><section class="admin-content">${state.admin.notice ? `<div class="admin-inline-status admin-notice-success" role="status">${h(state.admin.notice)}</div>` : ''}${renderContent()}</section>${renderObservedPanel()}</div>`;
    }

    function renderAdminConsole() {
      const shell = context.document.createElement('div');
      shell.className = 'shell';
      shell.innerHTML = context.localizeFragment(`<div class="screen page-screen admin-console-screen">${context.renderPageNav('Admin Console')}<main class="admin-console-page">${renderSections()}</main></div>`);
      return shell;
    }

    function normalizeAdminItems(payload) {
      return Array.isArray(payload?.items) ? payload.items.filter((item) => item && typeof item === 'object') : [];
    }

    function normalizeActiveSessionLimitInput(value) {
      const normalized = String(value ?? '').trim();
      if (!normalized) {
        return 30;
      }
      const parsed = Number(normalized);
      return Number.isInteger(parsed) && parsed > 0 ? parsed : 30;
    }

    function adminUserName(userId) {
      const value = String(userId || '');
      return state.admin.users.find((user) => user.id === value)?.username || value || 'unknown';
    }

    function adminUserById(userId) {
      const value = String(userId || '').trim();
      return state.admin.users.find((user) => user.id === value) || null;
    }

    function adminUserMeta(user) {
      const status = user?.enabled === false ? 'disabled' : user?.id || '';
      const roleId = adminUserRoleId(user);
      return [status, user?.email || '', roleId].filter(Boolean).join(' · ');
    }

    function adminUserRoleId(user) {
      return user?.roleId || (Array.isArray(user?.roleIds) ? user.roleIds[0] : '') || '';
    }

    function adminProjectVisibleName(project) {
      return projectVisibleName(project);
    }

    function adminProjectNameById(projectId, fallback = '') {
      const normalizedId = String(projectId || '').trim();
      const project = state.admin.projects.find((item) => String(item?.id || '').trim() === normalizedId);
      if (project) {
        return adminProjectVisibleName(project);
      }
      const normalizedFallback = String(fallback || '').trim();
      if (normalizedFallback && normalizedFallback !== normalizedId) {
        return normalizedFallback;
      }
      return 'Unknown project';
    }

    function adminAuditProjects() {
      const byId = new Map();
      for (const project of state.admin.projects) {
        const id = String(project?.id || '').trim();
        if (!id) {
          continue;
        }
        byId.set(id, {
          id,
          displayName: adminProjectVisibleName(project),
        });
      }
      for (const session of state.admin.sessions) {
        const id = String(session?.projectId || '').trim();
        if (!id || byId.has(id)) {
          continue;
        }
        byId.set(id, {
          id,
          displayName: adminProjectNameById(id, session?.projectDisplayName),
        });
      }
      return [...byId.values()].sort((left, right) => left.displayName.localeCompare(right.displayName));
    }

    function sortedAdminSessions() {
      const times = new Map(state.admin.sessions.map(session => [session, adminSessionSortTime(session)]));
      return [...state.admin.sessions].sort((left, right) => compareAdminSessions(left, right, times));
    }

    function compareAdminSessions(left, right, times) {
      return (times?.get(right) ?? adminSessionSortTime(right)) - (times?.get(left) ?? adminSessionSortTime(left))
        || String(right?.updatedAt || '').localeCompare(String(left?.updatedAt || ''))
        || String(right?.createdAt || '').localeCompare(String(left?.createdAt || ''))
        || String(left?.id || '').localeCompare(String(right?.id || ''));
    }

    function adminSessionSortTime(session) {
      const updated = Date.parse(String(session?.updatedAt || ''));
      if (Number.isFinite(updated)) {
        return updated;
      }
      const created = Date.parse(String(session?.createdAt || ''));
      return Number.isFinite(created) ? created : 0;
    }

    function adminEditingProject() {
      const id = String(state.admin.editingProjectId || '');
      return state.admin.projects.find((project) => project.id === id) || null;
    }

    function adminEditingRole() {
      const id = String(state.admin.editingRoleId || '');
      return state.admin.roles.find((role) => role.id === id) || null;
    }

    function adminEditingUser() {
      const id = String(state.admin.editingUserId || '');
      return state.admin.users.find((user) => user.id === id) || null;
    }

    function adminRoleProjectIds(role) {
      return Array.isArray(role?.projectGrants)
        ? role.projectGrants.map((grant) => String(grant?.projectId || '').trim()).filter(Boolean)
        : [];
    }

    function currentAdminPage() {
      return normalizeAdminPage(state.admin.page);
    }

    function normalizeAdminPage(page) {
      const value = String(page || '').trim();
      return ['projects', 'roles', 'users', 'sessions', 'system'].includes(value) ? value : 'sessions';
    }

    async function refreshAdminSettings(owns) {
      await loadAdminResource('settings', { force: true, renderAfter: false });
      if (!owns()) return null;
      state.admin.settingsLoadError = resources.get('settings').error;
      render();
      return state.admin.settings;
    }

    async function refreshAdminSessions({
      userId = state.admin.filterUserId, projectId = state.admin.filterProjectId,
      state: sessionState = state.admin.filterState, renderAfter = true, cursor = '',
    } = {}) {
      state.admin.filterUserId = String(userId || '');
      state.admin.filterProjectId = String(projectId || '');
      state.admin.filterState = normalizeAdminSessionState(sessionState);
      await loadAdminResource('sessions', { force: true, renderAfter, cursor });
      return state.admin.sessions;
    }

    async function onAdminProjectSubmit(event) {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const project = adminEditingProject();
      await saveAdminProject({
        id: String(project?.id || '').trim(),
        cwd: String(form.get('cwd') || '').trim(),
        displayName: String(form.get('displayName') || '').trim(),
        enabled: form.get('enabled') === 'on',
        showWorkDetailsToMembers: form.get('showWorkDetailsToMembers') === 'on',
        activeSessionLimit: normalizeActiveSessionLimitInput(form.get('activeSessionLimit')),
      });
    }

    async function onAdminRoleSubmit(event) {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      await saveAdminRole({
        id: String(form.get('id') || '').trim(),
        name: String(form.get('name') || '').trim(),
        projectIds: form.getAll('projectIds').map((value) => String(value || '').trim()).filter(Boolean),
      });
    }

    async function onAdminUserSubmit(event) {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const editingUserId = String(state.admin.editingUserId || '').trim();
      const baseUser = {
        id: editingUserId,
        username: String(form.get('username') || '').trim(),
        email: String(form.get('email') || '').trim(),
        enabled: form.get('enabled') === 'on',
        roleId: String(form.get('roleId') || '').trim(),
      };
      if (editingUserId) {
        await saveAdminUserAccess(baseUser);
        return;
      }
      await saveAdminUser({
        ...baseUser,
        password: String(form.get('password') || ''),
      });
    }

    function saveAdminProject(project) {
      const cwd = String(project.cwd || '').trim(), id = String(project.id || '').trim();
      return saveAdminRecord('project', id, id ? `/api/admin/projects/${encodeURIComponent(id)}` : '/api/admin/projects', id ? 'PATCH' : 'POST', {
        id: id || cwd, cwd, displayName: String(project.displayName || '').trim(), enabled: project.enabled !== false,
        showWorkDetailsToMembers: project.showWorkDetailsToMembers !== false,
        activeSessionLimit: project.activeSessionLimit == null ? 30 : project.activeSessionLimit,
      }, 'project');
    }

    function saveAdminRole(role) {
      return saveAdminRecord('role', state.admin.editingRoleId || '', '/api/admin/roles', 'POST', {
        id: String(role.id || '').trim(), name: String(role.name || '').trim(),
        projectIds: Array.isArray(role.projectIds) ? role.projectIds : [], projectGrants: projectGrantsFromProjectIds(role.projectIds),
      }, 'role');
    }

    function saveAdminUser(user) {
      const roleId = String(user.roleId || '').trim();
      return saveAdminRecord('user', '', '/api/admin/users', 'POST', {
        username: String(user.username || '').trim(), email: String(user.email || '').trim(), password: String(user.password || ''),
        enabled: user.enabled !== false, roleId, roleIds: roleId ? [roleId] : Array.isArray(user.roleIds) ? user.roleIds.slice(0, 1) : [],
      }, 'user');
    }

    function saveAdminUserAccess(user) {
      const id = String(user.id || '').trim(), roleId = String(user.roleId || '').trim();
      if (!id) return Promise.resolve(null);
      return saveAdminRecord('user', id, `/api/admin/users/${encodeURIComponent(id)}`, 'PATCH', {
        email: String(user.email || '').trim(), enabled: user.enabled !== false, roleId, roleIds: roleId ? [roleId] : [],
      }, 'user');
    }

    async function toggleAdminUserEnabled(userId, enabled) {
      const user = adminUserById(userId);
      if (!user) {
        return null;
      }
      return saveAdminUserAccess({
        id: user.id,
        email: String(user.email || '').trim(),
        enabled: enabled === true,
        roleId: adminUserRoleId(user),
      });
    }

    function deleteAdminUser(userId) {
      const id = String(userId || '').trim();
      return id ? saveAdminRecord('user', id, `/api/admin/users/${encodeURIComponent(id)}`, 'DELETE', undefined, 'user') : Promise.resolve(null);
    }

    function bindSidebarScrolling() {
      const sidebar = document.querySelector('.admin-sidebar');
      if (!sidebar) return;
      const style = globalObject.getComputedStyle?.(sidebar);
      if (style?.overflowX !== 'auto') return;
      const navigation = sidebar.parentElement;
      const padding = parseFloat(style.scrollPaddingInlineStart) || 0;
      const maximum = () => Math.max(0, sidebar.scrollWidth - sidebar.clientWidth);
      const syncEdges = () => {
        navigation.toggleAttribute('data-can-scroll-left', sidebar.scrollLeft > 1);
        navigation.toggleAttribute('data-can-scroll-right', sidebar.scrollLeft < maximum() - 1);
      };
      const reveal = button => {
        const range = maximum();
        if (!button || range <= 1) return;
        const viewport = sidebar.getBoundingClientRect();
        const target = button.getBoundingClientRect();
        const left = target.left - viewport.left - padding;
        const right = target.right - viewport.right + padding;
        const change = left < 0 ? left : Math.max(0, right);
        const scrollLeft = Math.max(0, Math.min(range, sidebar.scrollLeft + change));
        if (Math.abs(scrollLeft - sidebar.scrollLeft) > 1) sidebar.scrollLeft = scrollLeft;
      };
      const selected = sidebar.querySelector('[aria-current="page"]');
      const focused = document.activeElement?.closest?.('.admin-sidebar-button');
      const previous = sidebarSelections.get(sidebar);
      const width = sidebar.clientWidth;
      if (focused?.matches(':focus-visible') && sidebar.contains(focused)) reveal(focused);
      else if (previous?.selected !== selected || previous?.width !== width) reveal(selected);
      sidebarSelections.set(sidebar, { selected, width });
      syncEdges();
      listenRendered(sidebar, 'scroll', syncEdges, { passive: true });
      listenRendered(sidebar, 'focusin', event => reveal(event.target.closest('.admin-sidebar-button')));
    }

    function bindEvents() {
      bindSidebarScrolling();
      const menus = [...document.querySelectorAll('.admin-row-more')];
      const closeMenus = except => { for (const menu of menus) if (menu !== except) menu.open = false; };
      for (const menu of menus) listenRendered(menu, 'toggle', () => {
        if (!menu.open) return;
        closeMenus(menu);
        const panel = menu.querySelector('.admin-row-secondary'), bounds = menu.getBoundingClientRect();
        panel.style.left = `${Math.max(8, bounds.right - panel.offsetWidth)}px`;
        panel.style.top = `${Math.max(8, Math.min(bounds.bottom + 4, innerHeight - panel.offsetHeight - 8))}px`;
      });
      if (menus.length) {
        listenRendered(document, 'click', event => { if (!event.target.closest('.admin-row-more')) closeMenus(); });
        listenRendered(document, 'keydown', event => { if (event.key === 'Escape') { const open = menus.find(menu => menu.open); closeMenus(); open?.querySelector('summary')?.focus(); } });
        listenRendered(document, 'scroll', () => closeMenus(), { capture: true });
      }
      const filters = document.querySelector('.admin-filter-disclosure');
      if (filters) listenRendered(filters, 'toggle', () => { state.admin.filtersExpanded = filters.open; });
      const adminMultiUserToggle = document.querySelector('#admin-multi-user-toggle');
      if (adminMultiUserToggle) {
        listenRendered(adminMultiUserToggle, 'change', async (event) => {
          const enabled = event.target.checked;
          if (!enabled) {
            event.target.checked = true;
            const generation = getGeneration();
            const confirmed = await confirmAction({
              title: t('Disable multi-user mode?'),
              description: t('Team accounts and public shares will lose access. You may need to sign in again with the single-user password.'),
              confirmLabel: t('Disable'), cancelLabel: t('Cancel'),
              valid: () => isAuthRequestCurrent(generation) && isAdminPrincipal(),
            });
            if (!confirmed) return;
          }
          void updateAdminSettings({ multiUserEnabled: enabled });
        });
      }

      const adminSessionRefresh = document.querySelector('#admin-session-refresh');
      if (adminSessionRefresh) {
        listenRendered(adminSessionRefresh, 'click', () => {
          void refreshAdminSessions({ renderAfter: true });
        });
      }

      const adminSessionClearFilters = document.querySelector('#admin-session-clear-filters');
      if (adminSessionClearFilters) {
        listenRendered(adminSessionClearFilters, 'click', () => {
          void refreshAdminSessions({ userId: '', projectId: '', state: 'all', renderAfter: true });
        });
      }

      const adminSessionUserFilter = document.querySelector('#admin-session-user-filter');
      if (adminSessionUserFilter) {
        listenRendered(adminSessionUserFilter, 'change', (event) => {
          void refreshAdminSessions({ userId: event.target.value, renderAfter: true });
        });
      }

      const adminSessionProjectFilter = document.querySelector('#admin-session-project-filter');
      if (adminSessionProjectFilter) {
        listenRendered(adminSessionProjectFilter, 'change', (event) => {
          void refreshAdminSessions({ projectId: event.target.value, renderAfter: true });
        });
      }

      const adminSessionStateFilter = document.querySelector('#admin-session-state-filter');
      if (adminSessionStateFilter) {
        listenRendered(adminSessionStateFilter, 'change', (event) => {
          void refreshAdminSessions({ state: event.target.value, renderAfter: true });
        });
      }

      for (const form of document.querySelectorAll('form[data-admin-editor]')) {
        const update = (event) => {
          const input = event.target;
          if (!input?.name) return;
          const value = input.name === 'projectIds'
            ? [...form.querySelectorAll('[name="projectIds"]:checked')].map(control => control.value)
            : input.type === 'checkbox' ? input.checked : input.value;
          editors.edit(form.dataset.adminEditor, form.dataset.entityId || '', input.name, value);
          form.dataset.dirty = 'true';
          const status = form.querySelector('.admin-edit-status');
          if (status) status.textContent = t('Unsaved changes');
        };
        listenRendered(form, 'input', update); listenRendered(form, 'change', update);
      }

      for (const button of document.querySelectorAll('[data-admin-add]')) listenRendered(button, 'click', () => {
        const kind = button.dataset.adminAdd;
        state.admin[`editing${kind[0].toUpperCase()}${kind.slice(1)}Id`] = '';
        state.admin.editorKind = kind; state.admin.notice = '';
        render(); document.querySelector(`#admin-${kind}-form input`)?.focus();
      });
      for (const button of document.querySelectorAll('[data-admin-retry]')) listenRendered(button, 'click', () => { void loadAdminResource(button.dataset.adminRetry, { force: true }); });
      for (const button of document.querySelectorAll('[data-admin-session-page]')) listenRendered(button, 'click', () => {
        const page = Number(button.dataset.adminSessionPage);
        if (page * 30 >= state.admin.sessions.length && state.admin.sessionsHasMore) void refreshAdminSessions({ cursor: state.admin.sessionsNextCursor });
        else { state.admin.sessionsPage = Math.max(0, page); render(); }
        document.querySelector('.admin-content')?.scrollTo?.({ top: 0 });
      });
      for (const button of document.querySelectorAll('button[data-admin-page]')) {
        listenRendered(button, 'click', () => {
          cancelSessionOpen();
          state.admin.page = normalizeAdminPage(button.getAttribute('data-admin-page') || '');
          state.admin.editorKind = ''; state.admin.editingProjectId = ''; state.admin.editingRoleId = ''; state.admin.editingUserId = ''; state.admin.notice = '';
          render();
          void refreshAdminConsole({ force: false });
        });
      }

      for (const button of document.querySelectorAll('[data-admin-edit-project]')) {
        listenRendered(button, 'click', () => {
          state.admin.editingProjectId = button.getAttribute('data-admin-edit-project') || '';
          state.admin.editorKind = 'project'; state.admin.notice = '';
          render();
          document.querySelector('#admin-project-form input')?.focus();
        });
      }

      for (const button of document.querySelectorAll('[data-admin-edit-role]')) {
        listenRendered(button, 'click', () => {
          state.admin.editingRoleId = button.getAttribute('data-admin-edit-role') || '';
          state.admin.editorKind = 'role'; state.admin.notice = '';
          render();
          document.querySelector('#admin-role-form input')?.focus();
        });
      }

      for (const button of document.querySelectorAll('[data-admin-edit-user]')) {
        listenRendered(button, 'click', () => {
          state.admin.editingUserId = button.getAttribute('data-admin-edit-user') || '';
          state.admin.editorKind = 'user'; state.admin.notice = '';
          render();
          document.querySelector('#admin-user-form input')?.focus();
        });
      }

      const adminProjectEditCancel = document.querySelector('#admin-project-edit-cancel');
      if (adminProjectEditCancel) {
        listenRendered(adminProjectEditCancel, 'click', () => {
          editors.discard('project', state.admin.editingProjectId || '');
          state.admin.editingProjectId = ''; state.admin.editorKind = '';
          render();
          document.querySelector('[data-admin-add="project"]')?.focus();
        });
      }

      const adminRoleEditCancel = document.querySelector('#admin-role-edit-cancel');
      if (adminRoleEditCancel) {
        listenRendered(adminRoleEditCancel, 'click', () => {
          editors.discard('role', state.admin.editingRoleId || '');
          state.admin.editingRoleId = ''; state.admin.editorKind = '';
          render();
          document.querySelector('[data-admin-add="role"]')?.focus();
        });
      }

      const adminUserEditCancel = document.querySelector('#admin-user-edit-cancel');
      if (adminUserEditCancel) {
        listenRendered(adminUserEditCancel, 'click', () => {
          editors.discard('user', state.admin.editingUserId || '');
          state.admin.editingUserId = ''; state.admin.editorKind = '';
          render();
          document.querySelector('[data-admin-add="user"]')?.focus();
        });
      }

      const adminProjectForm = document.querySelector('#admin-project-form');
      if (adminProjectForm) {
        listenRendered(adminProjectForm, 'submit', (event) => {
          void onAdminProjectSubmit(event);
        });
      }

      const adminRoleForm = document.querySelector('#admin-role-form');
      if (adminRoleForm) {
        listenRendered(adminRoleForm, 'submit', (event) => {
          void onAdminRoleSubmit(event);
        });
      }

      const adminUserForm = document.querySelector('#admin-user-form');
      if (adminUserForm) {
        listenRendered(adminUserForm, 'submit', (event) => {
          void onAdminUserSubmit(event);
        });
      }

      for (const button of document.querySelectorAll('[data-admin-toggle-user-id]')) {
        listenRendered(button, 'click', () => {
          void toggleAdminUserEnabled(
            button.getAttribute('data-admin-toggle-user-id') || '',
            button.getAttribute('data-admin-toggle-user-enabled') === 'true',
          );
        });
      }

      for (const button of document.querySelectorAll('[data-admin-delete-user-id]')) {
        listenRendered(button, 'click', async () => {
          const userId = button.getAttribute('data-admin-delete-user-id') || '';
          const userName = adminUserById(userId)?.username || userId;
          const generation = getGeneration();
          const confirmed = await confirmAction({
            title: t('Delete user {name}?', { name: userName }),
            description: t('This user will lose access. This action cannot be undone.'),
            confirmLabel: t('Delete'), cancelLabel: t('Cancel'),
            valid: () => isAuthRequestCurrent(generation) && isAdminPrincipal()
              && Boolean(adminUserById(userId)) && state.authSession?.principal?.userId !== userId,
          });
          if (!confirmed) return;
          void deleteAdminUser(userId);
        });
      }

      for (const button of document.querySelectorAll('[data-admin-session-id]')) {
        listenRendered(button, 'click', () => {
          void openAdminObservedSession(button.getAttribute('data-admin-session-id') || '');
        });
      }

      const refreshSystem = document.querySelector('#admin-system-refresh');
      if (refreshSystem) listenRendered(refreshSystem, 'click', () => { void refreshAdminConsole(); });
    }

    function clear() {
      resources.clear();
      editors.clear();
    }

    return Object.freeze({
      renderAdminConsole, bindEvents, clear, refreshAdminConsole, refreshAdminSettings, refreshAdminSessions,
      saveAdminProject, saveAdminRole, saveAdminUser, saveAdminUserAccess, toggleAdminUserEnabled, deleteAdminUser,
    });
  }

  function confirmAction({ title, description, confirmLabel, cancelLabel, valid = () => true }) {
    const document = globalObject.document;
    if (!valid() || document.querySelector('.admin-confirm-dialog')) return Promise.resolve(false);
    return new Promise(resolve => {
      const dialog = document.createElement('dialog');
      dialog.className = 'admin-confirm-dialog';
      dialog.setAttribute('aria-labelledby', 'admin-confirm-title');
      dialog.setAttribute('aria-describedby', 'admin-confirm-description');
      const heading = document.createElement('h2'); heading.id = 'admin-confirm-title'; heading.textContent = title;
      const copy = document.createElement('p'); copy.id = 'admin-confirm-description'; copy.textContent = description;
      const actions = document.createElement('div'); actions.className = 'admin-form-actions';
      const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'ghost'; cancel.textContent = cancelLabel; cancel.autofocus = true;
      const confirm = document.createElement('button'); confirm.type = 'button'; confirm.className = 'danger'; confirm.textContent = confirmLabel;
      let settled = false;
      const finish = value => { if (settled) return; settled = true; observer.disconnect(); dialog.close(); dialog.remove(); resolve(value && valid()); };
      cancel.addEventListener('click', () => finish(false));
      confirm.addEventListener('click', () => finish(true));
      dialog.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
      dialog.addEventListener('keydown', event => event.stopPropagation());
      const observer = new MutationObserver(() => { if (!valid()) finish(false); });
      actions.append(cancel, confirm); dialog.append(heading, copy, actions); document.body.append(dialog);
      observer.observe(document.body, { childList: true, subtree: true });
      try { dialog.showModal(); cancel.focus(); } catch { finish(false); }
    });
  }

  // Observer history uses the same cursor contract as ordinary sessions. This
  // module is lazy so the administrative reader adds no startup transport cost.
  async function loadObserverPage(apiFetch, id, { signal, first = false, anchors = [] } = {}) {
    const query = first ? '&after=0' : anchors.slice(0, 3).map(anchor => `&anchor=${encodeURIComponent(anchor.id)}`).join('');
    const payload = await apiFetch(`/api/admin/sessions/${encodeURIComponent(id)}/timeline?limit=50${query}`, { signal });
    if (!Array.isArray(payload?.items) || !payload.session) throw new Error('History could not be loaded. Retry to recover your messages.');
    return { ...payload, session: {
      ...payload.session, mode: 'observer', readOnly: true, timeline: payload.items,
      ...(payload.timelineCheckpoint ? { timelineCheckpoint: payload.timelineCheckpoint } : {}),
      timelineComplete: payload.hasMore !== true, timelineNextBefore: payload.nextBefore ?? null,
      timelineHasNewer: payload.hasNewer === true, timelineNextAfter: payload.nextAfter ?? null,
    } };
  }

  async function openObserver(context, sessionId) {
    const { state } = context;
    const operation = context.start();
    const { owns } = operation;
    context.saveCurrentTimeline();
    context.stopStream();
    state.status = 'Loading session';
    state.statusTone = 'warn';
    state.admin.observedSessionLoading = true;
    state.error = '';
    state.admin.observedSessionError = '';
    context.render();
    try {
      const payload = await loadObserverPage(context.apiFetch, sessionId, { signal: operation.controller.signal, first: true });
      if (!owns()) return;
      const session = { ...payload.session, mode: payload.mode || payload.session.mode, readOnly: true };
      state.admin.observedSession = session;
      state.sessionId = session.id;
      state.currentSession = session;
      state.cwd = session.cwd || '';
      context.applySessionSettings(session);
      const page = context.normalizedHistoryPage(payload);
      if (context.canonicalHistoryPage(page)) {
        context.resetSessionHistoryWindow();
        state.timeline = [];
        state.batches = new Map();
        state.approvals = new Map();
      }
      if (!context.installVerifiedHistoryPage(session, page, { initial: true, fullHistory: true })) context.restoreTimelineForSession(session, { fullHistory: true });
      context.syncRuntimeStatusFromSession(session);
      state.chatReturnView = 'admin';
      state.view = context.isDesktopLayout() ? 'admin' : 'chat';
      state.admin.page = 'sessions';
      state.timelineShouldFollowLatest = false;
      state.timelineWindowEnd = null;
      state.sessionHistoryError = ''; state.sessionStatusError = '';
      state.admin.observedSessionLoading = false;
      state.status = 'Ready';
      state.statusTone = 'success';
      state.error = '';
      context.renderAtStart();
    } catch (error) {
      if (!owns()) return;
      state.admin.observedSessionError = error?.message || 'Request failed';
      if ([401, 403].includes(error?.status)) context.handleApiError(error);
    } finally {
      if (owns()) {
        state.admin.observedSessionLoading = false;
        context.render();
      }
      operation.finish();
    }
  }

  async function refreshObserver(context, { viewportSnapshot = null, signal = null, latest = false } = {}, owns = context.owns) {
    const { state, SESSION_READING } = context;
    const sessionId = state.sessionId;
    if (!owns()) return null;
    const startedViewport = viewportSnapshot || context.captureTimelineViewport();
    try {
      const payload = await loadObserverPage(context.apiFetch, sessionId, {
        signal, anchors: !latest && !startedViewport.shouldFollowLatest ? startedViewport.anchors : [],
      });
      if (!owns() || latest && !SESSION_READING.isCurrent(startedViewport)) return null;
      const snapshot = SESSION_READING.isCurrent(startedViewport) ? startedViewport : context.captureTimelineViewport();
      const session = payload.session;
      const previous = state.currentSession;
      state.sessionHistoryError = ''; state.sessionStatusError = '';
      state.admin.observedSession = session;
      state.currentSession = session;
      state.cwd = session.cwd || '';
      context.applySessionSettings(session);
      if (!context.installVerifiedHistoryPage?.(session, context.normalizedHistoryPage(payload), { fullHistory: true, latest, snapshot })) {
        // A legacy refresh may only replace the window if it covers its current anchors.
        if (!latest && !snapshot.shouldFollowLatest && snapshot.anchors.length
          && !snapshot.anchors.some(anchor => session.timeline.some(item => item.id === anchor.id))) {
          for (const key of ['timeline', 'timelineComplete', 'timelineNextBefore', 'timelineNextAfter', 'timelineHasNewer']) session[key] = previous[key];
        }
        context.restoreTimelineForSession(session, { fullHistory: true });
      }
      const runtimeStatus = context.syncRuntimeStatusFromSession(session);
      if (runtimeStatus.activeTurnId && state.turnId) context.restoreTurnEventCursor(sessionId, state.turnId, { onlyIfUnset: true });
      context.setTimelineOpenPositionForSession(session, snapshot);
      context.renderChatWithTimelineRestored(() => {});
      return session;
    } catch (error) {
      if (!owns()) return null;
      if (error?.status === 401) context.handleApiError(error);
      else if (error?.status === 403 || context.isMissingSessionError(error)) context.handleMissingSession(error, '', sessionId, { accessDenied: error?.status === 403 });
      else if (error?.name !== 'AbortError') {
        state.sessionHistoryError = error?.message || 'Request failed';
        state.sessionStatusError = state.sessionHistoryError;
        context.renderChatWithTimelineRestored(() => {});
      }
      return null;
    }
  }

  let observerScrollIntent = '';
  function observerInput(event, sessionId) {
    const downward = event.type === 'wheel' ? event.deltaY > 0
      : event.type !== 'keydown' || ['ArrowDown', 'PageDown', 'End', ' '].includes(event.key);
    observerScrollIntent = downward ? sessionId : '';
  }
  function observerScroll({ state, timeline, busy, moveTimelineWindow }) {
    if (observerScrollIntent !== state.sessionId || busy || state.sessionHistoryError
      || timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop > 120) return;
    // Consume once per user gesture. Restoring an anchor or a failed request
    // cannot recursively fetch the remainder of a large history.
    observerScrollIntent = '';
    moveTimelineWindow(1);
  }

  globalObject.CodexWebAdminUi = Object.freeze({ createRenderer, confirmAction, loadObserverPage, openObserver, refreshObserver, observerInput, observerScroll });
})(globalThis);
