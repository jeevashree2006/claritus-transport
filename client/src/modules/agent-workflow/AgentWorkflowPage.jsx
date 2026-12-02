/**
 * Agent workflow (route /agent-workflow).
 *   /agent-workflow               -> every requirement with what the AI agent did
 *   /agent-workflow?id=REQ-0001   -> that requirement's agent workflow, step by step
 */
import { useSearchParams } from 'react-router-dom';
import WorkflowDetail from './WorkflowDetail';
import WorkflowList from './WorkflowList';
import './AgentWorkflowPage.css';

export default function AgentWorkflowPage() {
  const [params, setParams] = useSearchParams();
  const id = params.get('id');

  const nav = {
    toList: () => setParams({}),
    toDetail: (ref) => setParams({ id: ref }),
  };

  return id ? <WorkflowDetail key={id} requirementRef={id} nav={nav} /> : <WorkflowList nav={nav} />;
}
