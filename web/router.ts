import { createRouter, createWebHistory } from 'vue-router'
import LoginView from './views/LoginView.vue'
import AppLayout from './layouts/AppLayout.vue'
import { session } from './stores/session'
import { rememberRedirect } from './utils/authRedirect'

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    permission?: string
    public?: boolean
  }
}

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior: (to, from, savedPosition) => savedPosition ?? { top: 0 },
  routes: [
    { path: '/login', component: LoginView, meta: { title: '登录', public: true } },
    {
      path: '/',
      component: AppLayout,
      children: [
        {
          path: '',
          component: () => import('./views/HomeView.vue'),
          meta: { title: '首页' },
        },
        { path: 'profiles', redirect: '/casdon_link/profiles' },
        {
          path: 'casdon_link/profiles',
          component: () => import('./views/casdon_link/ProfilesView.vue'),
          meta: { title: '机型规则', permission: 'profiles.read' },
        },
        {
          path: 'auth_code/auth_data',
          component: () => import('./views/auth_code/AuthDataView.vue'),
          meta: { title: '数据管理', permission: 'auth_data.read' },
        },
        {
          path: 'auth_code/device_remarks',
          component: () => import('./views/auth_code/DeviceRemarksView.vue'),
          meta: { title: '设备备注', permission: 'device_remarks.read' },
        },
        {
          path: ':pathMatch(.*)*',
          component: () => import('./views/NotFoundView.vue'),
          meta: { title: '页面不存在' },
        },
      ],
    },
  ],
})

router.beforeEach(async (to) => {
  if (to.meta.public) {
    if (to.path === '/login') {
      try {
        await session.ensure()
        if (session.state.loaded) return { path: '/' }
      } catch {
        // Not logged in: keep the login screen.
      }
    }
    return true
  }

  try {
    await session.ensure()
    if (to.meta.permission && !session.can(to.meta.permission)) {
      return { path: '/', query: { denied: '1' } }
    }
    return true
  } catch {
    if (to.fullPath && to.fullPath !== '/' && to.fullPath !== '/login') rememberRedirect(to.fullPath)
    return { path: '/login', query: to.fullPath && to.fullPath !== '/' ? { redirect: to.fullPath } : {} }
  }
})

router.afterEach((to) => {
  if (typeof document !== 'undefined') {
    document.title = to.meta.title ? `${to.meta.title} · Casdon 服务台` : 'Casdon 服务台'
  }
})
