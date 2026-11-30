import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitepress';

const base = process.env.SITE_BASE ?? '/iKi/';

export default defineConfig({
  base,
  outDir: './dist',
  cleanUrls: true,
  lastUpdated: true,

  title: 'iKi',
  description:
    'A TypeScript AI agent harness built around prompt caching, a TypeScript sandbox for MCP tools, and parallel git-worktree agents.',

  head: [
    ['link', { rel: 'icon', type: 'image/png', href: `${base}iki-icon.png` }],
    ['link', { rel: 'preconnect', href: 'https://fonts.googleapis.com' }],
    ['link', { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' }],
    [
      'link',
      {
        href: 'https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible+Next:ital,wght@0,400;0,500;0,600;0,700;1,400&family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,600;12..96,700&family=JetBrains+Mono:wght@400;500;600&family=Noto+Sans+SC:wght@400;500;600;700&display=swap',
        rel: 'stylesheet',
      },
    ],
  ],

  vite: {
    plugins: [tailwindcss()],
  },

  themeConfig: {
    logo: '/iki-icon.png',
    siteTitle: 'iKi',

    search: {
      provider: 'local',
      options: {
        locales: {
          zh: {
            translations: {
              button: {
                buttonText: '搜索文档',
                buttonAriaLabel: '搜索文档',
              },
              modal: {
                noResultsText: '没有找到相关内容',
                resetButtonTitle: '清空搜索',
                footer: {
                  selectText: '打开',
                  navigateText: '切换',
                  closeText: '关闭',
                },
              },
            },
          },
        },
      },
    },

    socialLinks: [
      { icon: 'github', link: 'https://github.com/irorange27/iKi' },
      { icon: 'npm', link: 'https://www.npmjs.com/package/@irorange27/iki' },
    ],
  },

  locales: {
    root: {
      label: 'English',
      lang: 'en-US',
      title: 'iKi',
      description:
        'A TypeScript AI agent harness built around prompt caching, a TypeScript sandbox for MCP tools, and parallel git-worktree agents.',
      themeConfig: {
        nav: [
          { text: 'Home', link: '/' },
          { text: 'Docs', link: '/docs/getting-started', activeMatch: '/docs/' },
          { text: 'Releases', link: 'https://github.com/irorange27/iKi/releases/latest' },
        ],
        sidebar: {
          '/docs/': [
            {
              text: 'Basics',
              items: [
                { text: 'Getting Started', link: '/docs/getting-started' },
                { text: 'Everyday Usage', link: '/docs/usage' },
              ],
            },
            {
              text: 'Features',
              items: [
                { text: 'MCP Integration', link: '/docs/mcp' },
                { text: 'TypeScript Code Sandbox (PTC)', link: '/docs/code-sandbox' },
                { text: 'Multi-Agent Swarm & Jobs', link: '/docs/swarm-and-jobs' },
                { text: 'IM Gateway & Platforms', link: '/docs/im-gateway' },
                { text: 'Context & Prompt Caching', link: '/docs/context-and-cache' },
              ],
            },
            {
              text: 'Developing iKi',
              items: [{ text: 'Codebase & Development', link: '/docs/architecture' }],
            },
          ],
        },
        editLink: {
          pattern: 'https://github.com/irorange27/iKi/edit/main/site/:path',
          text: 'Edit this page on GitHub',
        },
        outline: {
          label: 'On This Page',
        },
        footer: {
          message: 'Released under AGPL-3.0-only.',
          copyright: 'iKi',
        },
      },
    },

    zh: {
      label: '简体中文',
      lang: 'zh-CN',
      link: '/zh/',
      title: 'iKi',
      description:
        '用 TypeScript 写的开源 AI Agent 工具：重视 Prompt 缓存、用代码沙箱调 MCP 工具，并支持基于 git worktree 的多 Agent 并行协作。',
      themeConfig: {
        nav: [
          { text: '首页', link: '/zh/' },
          { text: '文档', link: '/zh/docs/getting-started', activeMatch: '/zh/docs/' },
          { text: '发布版本', link: 'https://github.com/irorange27/iKi/releases/latest' },
        ],
        sidebar: {
          '/zh/docs/': [
            {
              text: '开始使用',
              items: [
                { text: '快速开始', link: '/zh/docs/getting-started' },
                { text: '日常使用', link: '/zh/docs/usage' },
              ],
            },
            {
              text: '核心功能',
              items: [
                { text: 'MCP 接入', link: '/zh/docs/mcp' },
                { text: 'TypeScript 代码沙箱（PTC）', link: '/zh/docs/code-sandbox' },
                { text: '多 Agent 协作与后台任务', link: '/zh/docs/swarm-and-jobs' },
                { text: '即时通信网关与平台接入', link: '/zh/docs/im-gateway' },
                { text: '上下文与缓存', link: '/zh/docs/context-and-cache' },
              ],
            },
            {
              text: '参与开发',
              items: [{ text: '代码结构与开发', link: '/zh/docs/architecture' }],
            },
          ],
        },
        editLink: {
          pattern: 'https://github.com/irorange27/iKi/edit/main/site/:path',
          text: '在 GitHub 上编辑此页',
        },
        outline: {
          label: '本页目录',
        },
        docFooter: {
          prev: '上一篇',
          next: '下一篇',
        },
        lastUpdated: {
          text: '最后更新于',
        },
        darkModeSwitchLabel: '主题',
        lightModeSwitchTitle: '切换到浅色模式',
        darkModeSwitchTitle: '切换到深色模式',
        sidebarMenuLabel: '目录',
        returnToTopLabel: '回到顶部',
        langMenuLabel: '切换语言',
        footer: {
          message: '基于 AGPL-3.0-only 开源。',
          copyright: 'iKi',
        },
      },
    },
  },
});
