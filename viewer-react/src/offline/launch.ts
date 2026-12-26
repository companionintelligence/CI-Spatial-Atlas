import '@companionintelligence/tokens/tokens.css';
import { openDirections } from './directions';
import './launch.css';

const launch = document.querySelector<HTMLButtonElement>('#launch')!;
launch.onclick = () => openDirections(undefined, undefined, true);
launch.click();
