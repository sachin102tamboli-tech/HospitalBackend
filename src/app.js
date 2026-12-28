import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import patientRoutes from './routes/patients.js';
import doctorRoutes from './routes/doctors.js';
import appointmentRoutes from './routes/appointments.js';
import opdRoutes from './routes/opd.js';
import auditLogRoutes from './routes/audit-logs.js';
import departmentRoutes from './routes/departments.js';
import scheduleRoutes from './routes/schedules.js';
import visitRoutes from './routes/visits.js';
import prescriptionRoutes from './routes/prescriptions.js';
import medicineRoutes from './routes/medicines.js';
import labOrderRoutes from './routes/lab-orders.js';
import labTestRoutes from './routes/lab-tests.js';
import pharmacyRoutes from './routes/pharmacy.js';
import billingRoutes from './routes/billing.js';
import paymentRoutes from './routes/payments.js';
import bedRoutes from './routes/beds.js';
import admissionRoutes from './routes/admissions.js';
import chargeMasterRoutes from './routes/charge-masters.js';
import reportRoutes from './routes/reports.js';
import patientDocumentRoutes from './routes/patient-documents.js';
import expandedModuleRoutes from './routes/expanded-modules.js';
import { errorHandler } from './middleware/error-handler.js';
import { requestContext } from './middleware/request-context.js';
import { HttpError } from './utils/http-error.js';
import { connectDatabase } from './config/database.js';

const app = express();

app.disable('x-powered-by');
app.use(requestContext);
app.use((req, res, next) => {
  connectDatabase().then(
    () => next(),
    (error) => {
      console.error('MongoDB connection failed', { name: error.name, code: error.code });
      next(new HttpError(503, 'Database connection unavailable'));
    }
  );
});
app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    if (!origin || env.CORS_ORIGINS.includes(origin)) {
      return callback(null, true);
    }
    return callback(new HttpError(403, 'Origin is not allowed by CORS'));
  }
}));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/patients', patientRoutes);
app.use('/api/patients/:patientId/documents', patientDocumentRoutes);
app.use('/api/doctors', doctorRoutes);
app.use('/api/appointments', appointmentRoutes);
app.use('/api/opd', opdRoutes);
app.use('/api/audit-logs', auditLogRoutes);
app.use('/api/departments', departmentRoutes);
app.use('/api/schedules', scheduleRoutes);
app.use('/api/visits', visitRoutes);
app.use('/api/prescriptions', prescriptionRoutes);
app.use('/api/medicines', medicineRoutes);
app.use('/api/lab-orders', labOrderRoutes);
app.use('/api/lab-tests', labTestRoutes);
app.use('/api/pharmacy', pharmacyRoutes);
app.use('/api/invoices', billingRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/beds', bedRoutes);
app.use('/api/admissions', admissionRoutes);
app.use('/api/charge-masters', chargeMasterRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api', expandedModuleRoutes);

app.use((req, res) => res.status(404).json({ error: 'Route not found' }));
app.use(errorHandler);

export default app;
