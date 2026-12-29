import { useRouter } from '../lib/router-context';
import { IconRail } from './IconRail';
import { SettingsIcon, SpacesIcon } from './Icons';

/** The rail of the screens outside a space. */
export function LibraryRail({ active }: { active: 'spaces' | 'settings' }) {
  const { navigate } = useRouter();
  return (
    <IconRail
      items={[
        {
          id: 'spaces',
          label: 'Spaces',
          icon: <SpacesIcon />,
          active: active === 'spaces',
          onClick: () => navigate('/'),
        },
        {
          id: 'settings',
          label: 'Settings',
          icon: <SettingsIcon />,
          active: active === 'settings',
          dividerBefore: true,
          onClick: () => navigate('/settings'),
        },
      ]}
    />
  );
}
