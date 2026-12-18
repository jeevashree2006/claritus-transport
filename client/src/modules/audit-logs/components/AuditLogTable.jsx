import { Link } from 'react-router-dom';
import { Badge, Table } from '../../../components/ui-kit';
import { AgentIcon, formatAgo, formatWhen, moduleIcon, moduleLabel, moduleTone, recordHref, roleLabel } from '../utils/auditFormat';

function When({ value }) {
  const ago = formatAgo(value);
  return (
    <div className="audit-log__stack">
      <span className="audit-log__when-main">{ago || formatWhen(value)}</span>
      {ago && <span className="audit-log__muted audit-log__when">{formatWhen(value)}</span>}
    </div>
  );
}

function UserCell({ user }) {
  if (!user) return <span className="audit-log__muted">Unknown user</span>;
  const agent = user.role === 'agent';
  return (
    <div className="audit-user">
      <span className={`audit-user__avatar${agent ? ' audit-user__avatar--agent' : ` audit-user__avatar--${user.role || 'x'}`}`} aria-hidden="true">
        {agent ? <AgentIcon size={16} /> : (user.name || '?').trim().charAt(0).toUpperCase()}
      </span>
      <div className="audit-log__stack">
        <span className="audit-log__strong">{user.name}</span>
        <span className="audit-log__muted">{roleLabel(user.role)}</span>
      </div>
    </div>
  );
}

function RecordCell({ entry }) {
  const href = recordHref(entry);
  const label = entry.recordLabel || entry.recordId || '—';
  const ref = entry.recordType ? `${entry.recordType}${entry.recordId ? ` #${entry.recordId}` : ''}` : null;

  return (
    <div className="audit-log__stack">
      {href ? (
        <Link to={href} className="audit-log__record-link" onClick={(event) => event.stopPropagation()}>
          {label}
        </Link>
      ) : (
        <span className="audit-log__record-label">{label}</span>
      )}
      {ref && <span className="audit-log__muted">{ref}</span>}
    </div>
  );
}

const COLUMNS = [
  { key: 'when', header: 'When', render: (e) => <When value={e.createdAt} /> },
  { key: 'user', header: 'User', render: (e) => <UserCell user={e.user} /> },
  {
    key: 'action',
    header: 'Action',
    render: (e) => {
      const Icon = moduleIcon(e.module);
      const failed = e.action === 'sign_in_failed';
      return (
        <div className="audit-log__stack audit-log__action">
          <span className={failed ? 'audit-log__failed' : undefined}>{e.summary}</span>
          <span>
            <Badge tone={failed ? 'danger' : moduleTone(e.module)}>
              <Icon size={12} aria-hidden="true" className="audit-log__badge-icon" />
              {moduleLabel(e.module)}
            </Badge>
          </span>
        </div>
      );
    },
  },
  { key: 'record', header: 'Record', render: (e) => <RecordCell entry={e} /> },
  { key: 'ip', header: 'IP', render: (e) => <span className="audit-log__muted">{e.ip || '—'}</span> },
];

export default function AuditLogTable({ entries, onOpen }) {
  return (
    <Table
      columns={COLUMNS}
      data={entries}
      onRowClick={onOpen}
      caption="Audit log entries. Select a row to see its previous and new values."
      emptyMessage="No audit entries match these filters."
      className="audit-log__table"
    />
  );
}
