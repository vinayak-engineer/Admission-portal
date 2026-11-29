import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { queryClient } from './lib/api';
import Layout from './components/Layout';
import AuthGate from './components/AuthGate';
import { Toaster } from './components/ui';
import Dashboard from './pages/Dashboard';
import Universities from './pages/Universities';
import UniversityDetail from './pages/UniversityDetail';
import Courses from './pages/Courses';
import CourseDetail from './pages/CourseDetail';
import Shortlist from './pages/Shortlist';
import Applications from './pages/Applications';
import ApplicationDetail from './pages/ApplicationDetail';
import Documents from './pages/Documents';
import CalendarPage from './pages/Calendar';
import Discovery from './pages/Discovery';
import Automation from './pages/Automation';
import Profile from './pages/Profile';
import SettingsPage from './pages/Settings';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthGate>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/universities" element={<Universities />} />
            <Route path="/universities/:id" element={<UniversityDetail />} />
            <Route path="/courses" element={<Courses />} />
            <Route path="/courses/:id" element={<CourseDetail />} />
            <Route path="/shortlist" element={<Shortlist />} />
            <Route path="/applications" element={<Applications />} />
            <Route path="/applications/:id" element={<ApplicationDetail />} />
            <Route path="/documents" element={<Documents />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/discovery" element={<Discovery />} />
            <Route path="/automation" element={<Automation />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<div className="p-10 text-center text-slate-500">Page not found.</div>} />
          </Route>
        </Routes>
      </BrowserRouter>
      </AuthGate>
      <Toaster />
    </QueryClientProvider>
  </React.StrictMode>,
);
