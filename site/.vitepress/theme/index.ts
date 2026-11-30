import type { Theme } from 'vitepress';
import VPDefaultTheme from 'vitepress/theme';
import ArchitectureMap from './components/ArchitectureMap.vue';
import InteractiveWorkbench from './components/InteractiveWorkbench.vue';
import LandingPage from './components/LandingPage.vue';
import './custom.css';

const theme: Theme = {
  extends: VPDefaultTheme,
  enhanceApp({ app }) {
    app.component('LandingPage', LandingPage);
    app.component('InteractiveWorkbench', InteractiveWorkbench);
    app.component('ArchitectureMap', ArchitectureMap);
  },
};

export default theme;
