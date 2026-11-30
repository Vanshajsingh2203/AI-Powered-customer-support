import { useState } from 'react';
import { Bell, Inbox, Plus, Settings, Sparkles, Trash2, Users } from 'lucide-react';

import Alert from '../components/ui/Alert';
import Avatar from '../components/ui/Avatar';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import { Card, CardBody, CardHeader } from '../components/ui/Card';
import DataTable from '../components/ui/DataTable';
import { ConfirmDialog, Dialog } from '../components/ui/Dialog';
import Drawer from '../components/ui/Drawer';
import { EmptyState, ErrorState } from '../components/ui/EmptyState';
import { Field, Input, Select, Textarea } from '../components/ui/Field';
import Menu from '../components/ui/Menu';
import PageHeader from '../components/ui/PageHeader';
import Pagination from '../components/ui/Pagination';
import SearchInput from '../components/ui/SearchInput';
import { Skeleton, SkeletonText } from '../components/ui/Skeleton';
import Spinner from '../components/ui/Spinner';
import StatTile from '../components/ui/StatTile';
import Tabs from '../components/ui/Tabs';
import CopilotPanel from '../features/ai/CopilotPanel';
import { BarList, StackedBar } from '../features/admin/Charts';
import Composer from '../features/conversation/Composer';
import ConnectionStatus from '../features/conversation/ConnectionStatus';
import ConversationFeed from '../features/conversation/ConversationFeed';
import ChatThread from '../features/conversation/ChatThread';
import { STATUS_META, TICKET_PRIORITIES, TICKET_STATUSES } from '../features/tickets/constants';
import PriorityIndicator from '../features/tickets/PriorityIndicator';
import StatusBadge from '../features/tickets/StatusBadge';
import { useToast } from '../hooks/useToast';
import PageContainer from '../layouts/PageContainer';
import styles from './UiGallery.module.css';

// Sample content for previewing components only (development builds).
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();

const SAMPLE_MESSAGES = [
  { id: 'm1', sender_id: 'c1', sender_name: 'Sample Customer', sender_role: 'CUSTOMER', content: 'Example customer message.', is_internal: false, created_at: minutesAgo(50) },
  { id: 'm2', sender_id: 'a1', sender_name: 'Sample Agent', sender_role: 'AGENT', content: 'Example public reply from an agent.', is_internal: false, created_at: minutesAgo(40) },
  { id: 'm3', sender_id: 'a1', sender_name: 'Sample Agent', sender_role: 'AGENT', content: 'Example internal note, visible to staff only.', is_internal: true, created_at: minutesAgo(30) },
];

const IDLE = { data: null, loading: false, error: null, generatedAt: null };

/**
 * Development-only component gallery (route /__ui, never in production
 * builds). Lets the design system be reviewed in isolation.
 */
function UiGallery() {
  const toast = useToast();
  const [tab, setTab] = useState('one');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState('reply');
  const [page, setPage] = useState(3);

  return (
    <PageContainer width="wide">
      <PageHeader eyebrow="Development only" title="UI gallery" description="Every shared component in one place." />

      <div className={styles.grid}>
        <Card>
          <CardHeader title="Buttons" />
          <CardBody>
            <div className={styles.row}>
              <Button variant="primary" icon={Plus}>Primary</Button>
              <Button>Secondary</Button>
              <Button variant="ghost">Ghost</Button>
              <Button variant="danger" icon={Trash2}>Danger</Button>
              <Button variant="ai" icon={Sparkles}>AI</Button>
              <Button variant="aiSolid" icon={Sparkles}>AI solid</Button>
              <Button variant="internal">Internal</Button>
              <Button loading>Loading</Button>
              <Button disabled>Disabled</Button>
              <Button iconOnly icon={Settings} label="Settings" />
              <Button size="sm">Small</Button>
              <Button size="lg" variant="primary">Large</Button>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Badges, status & priority" />
          <CardBody>
            <div className={styles.row}>
              {['neutral', 'subtle', 'accent', 'success', 'warning', 'danger', 'info', 'ai', 'internal'].map((tone) => (
                <Badge key={tone} tone={tone} dot>{tone}</Badge>
              ))}
            </div>
            <div className={styles.row}>
              {TICKET_STATUSES.map((status) => <StatusBadge key={status} status={status} />)}
            </div>
            <div className={styles.row}>
              {TICKET_PRIORITIES.map((priority) => <PriorityIndicator key={priority} priority={priority} />)}
            </div>
            <div className={styles.row}>
              {['Ada Lovelace', 'Grace Hopper', 'Alan Turing', 'Katherine Johnson'].map((name) => <Avatar key={name} name={name} />)}
              <ConnectionStatus status="live" />
              <ConnectionStatus status="reconnecting" />
              <ConnectionStatus status="offline" onReconnect={() => {}} />
              <Spinner size={18} label="Loading" />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Forms" />
          <CardBody>
            <div className={styles.stack}>
              <Field id="g-name" label="Name" required hint="Helpful hint"><Input id="g-name" /></Field>
              <Field id="g-error" label="With error" error="This field is required."><Input id="g-error" invalid /></Field>
              <Field id="g-select" label="Select"><Select id="g-select"><option>One</option><option>Two</option></Select></Field>
              <Field id="g-text" label="Textarea" optional><Textarea id="g-text" autoGrow rows={3} /></Field>
              <SearchInput onSearch={() => {}} />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Overlays & feedback" />
          <CardBody>
            <div className={styles.row}>
              <Button onClick={() => setDialogOpen(true)}>Dialog</Button>
              <Button onClick={() => setConfirmOpen(true)}>Confirm</Button>
              <Button onClick={() => setDrawerOpen(true)}>Drawer</Button>
              <Menu
                items={[
                  { key: 'a', label: 'Action', icon: Inbox },
                  { key: 'b', label: 'With description', description: 'Secondary text', icon: Users },
                  { key: 'd', divider: true },
                  { key: 'c', label: 'Delete', danger: true, icon: Trash2 },
                ]}
                trigger={(props) => <Button {...props}>Menu</Button>}
              />
              <Button onClick={() => toast.success('Saved', { description: 'A success toast.' })}>Toast</Button>
              <Button onClick={() => toast.error('Failed', { description: 'An error toast.' })}>Error toast</Button>
              <Button onClick={() => toast.internal('Internal note added')}>Internal toast</Button>
            </div>
            <div className={styles.stack}>
              <Alert tone="info" title="Info">Informational message.</Alert>
              <Alert tone="warning">Warning message.</Alert>
              <Alert tone="danger">Error message.</Alert>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Tabs & pagination" />
          <CardBody>
            <div className={styles.stack}>
              <Tabs items={[{ value: 'one', label: 'One', count: 4 }, { value: 'two', label: 'Two' }, { value: 'three', label: 'Three', icon: Bell }]} value={tab} onChange={setTab} />
              <Tabs variant="segmented" items={[{ value: 'one', label: 'One' }, { value: 'two', label: 'Two' }]} value={tab} onChange={setTab} />
              <Pagination page={page} totalPages={12} total={178} pageSize={15} onChange={setPage} />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Stats & charts" />
          <CardBody>
            <div className={styles.stats}>
              <StatTile icon={Inbox} label="Tile" value={128} tone="accent" hint="Hint" />
              <StatTile icon={Users} label="Loading" loading />
            </div>
            <StackedBar
              ariaLabel="Example"
              segments={TICKET_STATUSES.map((status, index) => ({ key: status, label: STATUS_META[status].label, value: (index + 1) * 3, color: STATUS_META[status].color }))}
            />
            <BarList rows={[{ key: 'a', label: 'Alpha', value: 12 }, { key: 'b', label: 'Beta', value: 7 }]} />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="States" />
          <EmptyState icon={Inbox} title="Empty state" description="Nothing here yet." action={<Button variant="primary">Action</Button>} />
          <ErrorState compact message="Something failed." onRetry={() => {}} />
          <CardBody><SkeletonText lines={3} /><Skeleton height={40} style={{ marginTop: 12 }} /></CardBody>
        </Card>

        <Card>
          <CardHeader title="Table" />
          <DataTable
            columns={[{ key: 'name', header: 'Name' }, { key: 'value', header: 'Value', align: 'right' }]}
            rows={[{ id: 1, name: 'Row one', value: 10 }, { id: 2, name: 'Row two', value: 20 }]}
            renderCard={(row) => <span>{row.name}: {row.value}</span>}
          />
        </Card>

        <Card className={styles.wide}>
          <CardHeader title="Conversation (staff feed / customer thread)" />
          <div className={styles.split}>
            <ConversationFeed messages={SAMPLE_MESSAGES} currentUserId="a1" />
            <ChatThread messages={SAMPLE_MESSAGES} currentUserId="c1" />
          </div>
          <CardBody>
            <Composer value={draft} onChange={setDraft} onSubmit={() => setDraft('')} allowNotes mode={mode} onModeChange={setMode} />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Copilot (idle)" />
          <CardBody>
            <CopilotPanel summary={IDLE} reply={IDLE} onGenerateSummary={() => {}} onGenerateReply={() => {}} onInsertReply={() => {}} />
          </CardBody>
        </Card>
      </div>

      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} title="Dialog title" description="Supporting description." footer={<Button variant="primary" onClick={() => setDialogOpen(false)}>Done</Button>}>
        Dialog body content.
      </Dialog>
      <ConfirmDialog open={confirmOpen} onCancel={() => setConfirmOpen(false)} onConfirm={() => setConfirmOpen(false)} tone="danger" icon={Trash2} title="Delete item?" description="This can’t be undone." confirmLabel="Delete" />
      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title="Drawer">Drawer content.</Drawer>
    </PageContainer>
  );
}

export default UiGallery;
