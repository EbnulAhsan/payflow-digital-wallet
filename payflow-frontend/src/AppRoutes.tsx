import { Route, Routes } from 'react-router-dom';
import RequireAuth from './auth/RequireAuth';
import RequireRole from './auth/RequireRole';
import { NAV_ITEMS, SET_PASSWORD_PATH } from './auth/roleAccess';
import AppLayout from './components/AppLayout';
import AdminAllocations from './pages/AdminAllocations';
import AdminAudit from './pages/AdminAudit';
import AdminUserDetail from './pages/AdminUserDetail';
import AdminUsers from './pages/AdminUsers';
import CashIn from './pages/CashIn';
import Dashboard from './pages/Dashboard';
import Landing from './pages/Landing';
import Login from './pages/Login';
import NoAccess from './pages/NoAccess';
import Profile from './pages/Profile';
import Register from './pages/Register';
import RoleScreen from './pages/RoleScreen';
import SendMoney from './pages/SendMoney';
import SetPassword from './pages/SetPassword';

// Screens wired to the API; every other path shows its SRS placeholder.
function screenFor(path: string) {
  switch (path) {
    case '/dashboard':
      return <Dashboard />;
    case '/profile':
      return <Profile />;
    case '/agent/cash-in':
      return <CashIn />;
    case '/send':
      return <SendMoney />;
    // Distinct keys: moving between Users and Agents must start a fresh
    // screen, or React keeps the previous screen's role filter.
    case '/admin/users':
      return <AdminUsers key="users" />;
    case '/admin/agents':
      return <AdminUsers key="agents" fixedRole="AGENT" />;
    case '/admin/allocations':
      return <AdminAllocations />;
    case '/admin/audit':
      return <AdminAudit />;
    default:
      return <RoleScreen />;
  }
}

// Kept apart from App so tests can mount the routes in a MemoryRouter.
export default function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route element={<RequireAuth />}>
        {/* FR-ADM-03: stands alone, without the menu of other screens. */}
        <Route path={SET_PASSWORD_PATH} element={<SetPassword />} />
        <Route element={<AppLayout />}>
          <Route path="/no-access" element={<NoAccess />} />
          {NAV_ITEMS.map((item) => (
            <Route key={item.path} element={<RequireRole roles={item.roles} />}>
              <Route path={item.path} element={screenFor(item.path)} />
            </Route>
          ))}
          <Route element={<RequireRole roles={['ADMIN']} />}>
            <Route path="/admin/users/:id" element={<AdminUserDetail />} />
          </Route>
          <Route path="*" element={<NoAccess />} />
        </Route>
      </Route>
    </Routes>
  );
}
