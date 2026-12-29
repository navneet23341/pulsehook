const {pool} = require('../lib/db')

const markFailed =async (delivery_id) => {
    await pool.query(`update deliveries set status = 'pending' , attempt_count = attempt_count+1 , 
                    next_attempt_at = now() + interval '10 seconds' , locked_until = NULL
                    where id = $1`,[delivery_id])
}

const claimDeliveries = async () => {
    const client = await pool.connect();
    try{
        await client.query('begin');
        const result = await client.query(`WITH selected AS (
                                            SELECT id FROM deliveries WHERE 
                                            (status = 'pending' AND next_attempt_at <= now())
                                            OR
                                            (status = 'in_progress' AND locked_until < now())
                                            ORDER BY created_at ASC LIMIT 5 FOR UPDATE SKIP LOCKED)
                                            UPDATE deliveries SET status = 'in_progress' , locked_until = now() + INTERVAL '60 seconds'
                                            WHERE id IN (select id from selected)
                                            returning * `)
        await client.query('commit');
        return result.rows;
    }
    catch(error){
        await client.query('rollback');
        throw error;
    }
    finally{
        client.release();
    }
}

const processDeliveries = async (claimed) =>{
    const jointAll = await pool.query(`SELECT d.id as delivery_id , e.payload , ep.url , ep.secret FROM deliveries AS d
                                        JOIN events AS e ON d.event_id = e.id
                                        JOIN endpoints AS ep ON d.endpoint_id = ep.id
                                        where d.id = any($1::uuid[])`, [claimed.map(delivery => delivery.id)])
        
    for(const one of jointAll.rows){
        const {delivery_id , payload , secret , url} = one;
        await pool.query('insert into delivery_attempts (delivery_id) values ($1)',[delivery_id]);
        try{
            const response = await fetch(url, {
                method:'POST',
                headers:{
                    'Content-type':'Application/json' 
                },
                body: JSON.stringify({payload})
            });
            console.log(url);
            console.log(response.status);
            console.log(response.ok);
            if(response.ok){
            await pool.query(`update deliveries set status = 'delivered' , delivered_at = now(), locked_until = NULL where id = $1`, [delivery_id]);
            }
            else{
                await markFailed(delivery_id);
            }
        }
        catch(error){
            await markFailed(delivery_id);
            console.log(error)
        }
    }
}

async function startWorker(){
    const claimed = await claimDeliveries();
    await processDeliveries(claimed);
}

startWorker();