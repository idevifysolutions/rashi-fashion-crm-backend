import {seedOwner} from './owner-fixture.mjs'
await seedOwner('Before123')
if(!process.env.QA_WEB_URL)process.env.QA_UI='1'
await import('../start.mjs')
