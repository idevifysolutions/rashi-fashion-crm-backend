import express from 'express'
import { configureHttp } from './middleware/http.js'
import { router } from './routes/api.js'
export { shutdown } from './config/db.js'
export const app = express()
configureHttp(app)
app.use('/api', router)
