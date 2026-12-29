const express = require('express');
const app = express();

app.use(express.json());
const auth = require('./middleware/auth');

const crypto = require('crypto');
const {pool} = require('../lib/db');

app.get('/health',auth,(req , res)=>{
    res.status(200).json({
        status: "success",
        service: "pulsehook"
    })
})

app.post("/accounts",async (req, res) =>{
    try{
        if(!req.body.name){
            return res.status(400).json(
                { error: 'Name is required' }
            )
        }
        const name = req.body.name;
        const key = crypto.randomBytes(32).toString('hex');
        const hashedkey = crypto.createHash('sha256').update(key).digest('hex');
        const result = await pool.query('insert into accounts (name ,api_key_hash) values ($1 , $2) returning id , name, created_at', [name ,hashedkey]);
        res.status(201).json({
            account: result.rows[0],
            api_key: key , 
            'message': 'account created successfully and please see your api key'});

    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Internal server error' });
    }
})

app.post('/endpoints', auth , async (req , res)=>{
    try{
        const id = req.account.id;
        const {url , event_types } = req.body;

        if(!url || !Array.isArray(event_types)){
            return res.status(400).json({
                error: 'url , event_types are required'
            })
        }

        if(event_types.length === 0){
            return res.status(400).json({
                error: 'event type array should not be empty'
            })
        }

        const invalidEventType = event_types.some(
            type => typeof type !== 'string' || type.trim() === ''
        );

        if(invalidEventType){
            return res.status(400).json({
                error: 'invalid event type , event_type must be non empty string'
            })
        };

        const secret = crypto.randomBytes(32).toString('hex');

        const result = await pool.query('insert into endpoints (account_id , url , event_types , secret) values ($1 , $2 , $3 , $4) returning id , url , event_types, secret',[id , url , event_types , secret]);
        res.status(201).json({
            message: 'endpoint created successfully',
            endpoint: result.rows[0]
        })
    }
    catch(err){
        console.error(err);
        res.status(500).json({ error: 'Internal server error' });
    }
})

app.post('/events' , auth ,async (req ,res) => {
    try{
        const id = req.account.id;
        const {event_type , payload , idempotency_key} = req.body;

        if(!event_type || typeof event_type !== 'string'){
            return res.status(400).json({
                error: 'invalid event type or not provided'
            })
        }
        if(event_type.trim() === ''){
            return res.status(400).json({
                error: 'empty event not allowed'
            })
        }

        if(payload === null || typeof payload !== 'object' || Array.isArray(payload)){
            return res.status(400).json({
                error: 'invalid payload or not provided'
            })
        }

        if(typeof idempotency_key !== 'string' || idempotency_key.trim() === ''){
            return res.status(400).json({
                error: 'idempotency key not provided'
            })
        }

        const cleanEventType = event_type.trim();
        const cleanIdempotencyKey = idempotency_key.trim();

        const client = await pool.connect();
        try{
            await client.query('begin');

            const result = await client.query('insert into events (account_id, event_type , payload , idempotency_key) values ($1 , $2 , $3 , $4) on conflict (account_id , idempotency_key) do nothing returning id',[id, cleanEventType, payload, cleanIdempotencyKey])
            
            if(result.rows.length === 0){
                const newrow = await client.query('select id, event_type , payload = $3::jsonb AS payload_matches from events where account_id = $1 and idempotency_key = $2',[id , cleanIdempotencyKey, payload])
                
                if(newrow.rows.length === 0){
                    await client.query('ROLLBACK');
                    return res.status(500).json({
                        error: 'could not retrive existing event'
                    })
                }
                const existingrow = newrow.rows[0];
                if(existingrow.event_type === cleanEventType && existingrow.payload_matches){
                    await client.query('COMMIT');
                    return res.status(200).json({
                        message: 'duplicate event already accepted',
                        event_id: existingrow.id
                    })
                }
                else{
                    await client.query('rollback');
                    return res.status(409).json({
                        error: 'idempotency key are already used with different event data'
                    })
                }
            }
            else{
                const fetchEndpoints = await client.query(`select id , account_id , url , secret , event_types , active 
                    from endpoints where account_id = $1 
                    and ($2 = any(event_types) or '*' = any(event_types))
                    and active = true`, [id , cleanEventType])

                for(const endpoint of fetchEndpoints.rows){
                    await client.query(`insert into deliveries (event_id , endpoint_id) 
                        values ($1, $2)`,[result.rows[0].id , endpoint.id])
                }
                await client.query('commit');

                return res.status(202).json({
                    message: 'event accepted',
                    event_id: result.rows[0].id
                })
            }
        }
        catch(error){
            await client.query('rollback');
            throw error;
        }
        finally{
            client.release();
        }
    }
    catch(error){
        console.error(error);
        res.status(500).json({
            error: 'internal server error'
        });
    } 
})

app.listen(3000, ()=>{
    console.log("server is listening on port 3000");
})