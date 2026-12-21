import { Schema } from 'mongoose'
// Keep legacy fields, collection names and the existing database-managed indexes.
export function modelsFor(connection) {
  const options = { versionKey: false, strict: false, autoIndex: false, autoCreate: false }
  function model(name, collection, fields) {
    return connection.model(name, new Schema(fields, options), collection)
  }
  const required = { type: String, required: true }
  const common = { space: required, id: required, branch: required, unit: String }
  const User = model('User', 'users', {
    ...common,
    name: required,
    login: required,
    role: { type: String, required: true, enum: ['superadmin', 'admin', 'enduser', 'salesperson'] },
    active: Boolean,
    version: Number,
    phone: String,
    email: String,
    hash: String,
    salt: String,
    years: Number,
    age: Number,
    expertise: String,
  })
  const Visit = model('Visit', 'visits', {
    ...common,
    name: required,
    phone: String,
    category: required,
    budget: Number,
    status: required,
    enteredBy: String,
    staff: String,
    created: Date,
    closed: Date,
  })
  const Report = model('Report', 'reports', {
    ...common,
    day: required,
    sales: { type: Number, min: 0, required: true },
    gp: { type: Number, required: true },
    cash: Number,
    upi: Number,
    card: Number,
    foot: Number,
    bank: String,
    author: String,
    authorId: String,
    submittedAt: Date,
  })
  const Branch = model('Branch', 'branches', {
    _id: String,
    name: required,
    units: [String],
    photos: Schema.Types.Mixed,
  })
  return { User, Visit, Report, Branch }
}
