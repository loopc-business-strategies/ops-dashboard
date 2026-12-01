import axios, { API_ORIGIN } from './client'

const BASE = `${API_ORIGIN}/api/attendance`

const getSummary = async (_token, date) =>
  (await axios.get(`${BASE}/summary`, { params: { date } })).data

const getRecords = async (_token, params = {}) =>
  (await axios.get(`${BASE}/records`, { params })).data

const markRecord = async (_token, data) =>
  (await axios.post(`${BASE}/records`, data)).data

const getMyAttendance = async (_token) =>
  (await axios.get(`${BASE}/me`)).data

const getMonthStats = async (_token, year, month) =>
  (await axios.get(`${BASE}/month-stats`, { params: { year, month } })).data

const getLeaveRequests = async (_token, status = 'all') =>
  (await axios.get(`${BASE}/leave`, { params: { status } })).data

const createLeaveRequest = async (_token, data) =>
  (await axios.post(`${BASE}/leave`, data)).data

const reviewLeaveRequest = async (_token, id, data) =>
  (await axios.put(`${BASE}/leave/${id}/decision`, data)).data

const scanQrAttendance = async (_token, data) =>
  (await axios.post(`${BASE}/qr-scan`, data)).data

const attendanceAPI = {
  getSummary,
  getRecords,
  markRecord,
  getMyAttendance,
  getMonthStats,
  getLeaveRequests,
  createLeaveRequest,
  reviewLeaveRequest,
  scanQrAttendance,
}

export default attendanceAPI
