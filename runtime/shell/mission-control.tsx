import { MissionControlScreen } from '@/features/sessions/index';
import { MissionPluginWorkspace } from '@/features/extensions/index';

export function MissionControl() {
  return <MissionControlScreen WorkspaceHost={MissionPluginWorkspace} />;
}
