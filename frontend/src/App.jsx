import { Routes, Route } from 'react-router-dom'
import Dashboard from './pages/Dashboard'
import ApiDetail from './pages/ApiDetail'

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Dashboard />} />
      <Route path="/apis/:id" element={<ApiDetail />} />
    </Routes>
  )
}